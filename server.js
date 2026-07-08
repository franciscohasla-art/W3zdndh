const express = require('express');
const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'data.json');

app.use(express.json());

// Veri tabanı ilk kurulum (Asla silinmez, kalıcıdır)
if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify({ tokens: [], messages: [], selectedTarget: "", prefix: "" }, null, 2));
}

function loadData() {
    try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } 
    catch (e) { return { tokens: [], messages: [], selectedTarget: "", prefix: "" }; }
}
function saveData(data) { fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2)); }

// Global Bot Durumu
let isRunning = false;
let botInterval = null;

// ---- KEEP ALIVE (ASLA UYUMAMA) SISTEMI ----
setInterval(() => {
    // Kendi yerel sunucusunu pingler
    fetch(`http://localhost:${PORT}/ping`).catch(() => {});
    
    // Railway URL'sini ortam değişkeninden çekip pingler
    if (process.env.RAILWAY_STATIC_URL) {
        const url = process.env.RAILWAY_STATIC_URL.startsWith('http') ? process.env.RAILWAY_STATIC_URL : `https://${process.env.RAILWAY_STATIC_URL}`;
        fetch(`${url}/ping`).catch(() => {});
    }
}, 10000); // 10 Saniyede bir çift ping

app.get('/ping', (req, res) => res.send('ALIVE'));

// ---- API ENDPOINTS ----
app.get('/api/data', (req, res) => res.json(loadData()));
app.post('/api/save', (req, res) => {
    let current = loadData();
    const updated = { ...current, ...req.body };
    saveData(updated);
    res.json({ status: 'ok' });
});

app.get('/api/status', (req, res) => res.json({ isRunning }));

// Tokenların Sunucu ve Gruplarını Çekme (Discord API)
app.get('/api/fetch-targets', async (req, res) => {
    const data = loadData();
    let targets = [];

    for (let token of data.tokens) {
        if (!token.trim()) continue;
        try {
            // Sunucuları çek
            const guildRes = await fetch('https://discord.com/api/v9/users/@me/guilds', {
                headers: { 'Authorization': token }
            });
            if (guildRes.ok) {
                const guilds = await guildRes.json();
                guilds.forEach(g => targets.push({ id: g.id, name: `[Sunucu] ${g.name}`, type: 'guild' }));
            }

            // DM / Grup Sohbetlerini Çek
            const dmRes = await fetch('https://discord.com/api/v9/users/@me/channels', {
                headers: { 'Authorization': token }
            });
            if (dmRes.ok) {
                const dms = await dmRes.json();
                dms.forEach(d => {
                    const name = d.name || d.recipients?.map(r => r.username).join(', ') || 'Grup/DM';
                    targets.push({ id: d.id, name: `[Grup/DM] ${name}`, type: 'dm' });
                });
            }
        } catch (err) { console.error("Discord çekme hatası:", err); }
    }
    // Tekilleştir
    const uniqueTargets = Array.from(new Map(targets.map(item => [item.id, item])).values());
    res.json(uniqueTargets);
});

// Kanalları Çekme (Eğer sunucu seçildiyse içindeki metin kanalları için)
app.get('/api/fetch-channels/:guildId', async (req, res) => {
    const data = loadData();
    let channels = [];
    for (let token of data.tokens) {
        try {
            const resChannels = await fetch(`https://discord.com/api/v9/guilds/${req.params.guildId}/channels`, {
                headers: { 'Authorization': token }
            });
            if (resChannels.ok) {
                const list = await resChannels.json();
                // Sadece metin kanalları (type: 0)
                channels = list.filter(c => c.type === 0).map(c => ({ id: c.id, name: `# ${c.name}` }));
                break; 
            }
        } catch(e){}
    }
    res.json(channels);
});

// ---- MOTORU BAŞLAT / DURDUR ----
app.post('/api/start', (req, res) => {
    const { speed } = req.body; // milisaniye cinsinden hız
    if (isRunning) return res.json({ status: 'already_running' });

    isRunning = true;
    const delay = parseInt(speed) || 5000;

    botInterval = setInterval(async () => {
        if (!isRunning) return;
        const data = loadData();
        if (!data.tokens.length || !data.messages.length || !data.selectedTarget) return;

        // Havuzdan rastgele seçimler veya sıralı (Burada rastgele seçiyor)
        const randomToken = data.tokens[Math.floor(Math.random() * data.tokens.length)];
        let randomMessage = data.messages[Math.floor(Math.random() * data.messages.length)];
        
        if (data.prefix) {
            randomMessage = `${data.prefix} ${randomMessage}`;
        }

        try {
            // Yazıyor (Typing) Efekti Gönder
            await fetch(`https://discord.com/api/v9/channels/${data.selectedTarget}/typing`, {
                method: 'POST',
                headers: { 'Authorization': randomToken }
            });

            // Kısa bir yapay gecikme (Gerçekçi görünüm)
            setTimeout(async () => {
                await fetch(`https://discord.com/api/v9/channels/${data.selectedTarget}/messages`, {
                    method: 'POST',
                    headers: {
                        'Authorization': randomToken,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({ content: randomMessage })
                });
            }, 1500);

        } catch (e) { console.error("Gönderim hatası yakalandı (Sistem durdurulmadı):", e); }

    }, delay);

    res.json({ status: 'started' });
});

app.post('/api/stop', (req, res) => {
    isRunning = false;
    clearInterval(botInterval);
    res.json({ status: 'stopped' });
});

// ---- FRONTEND ARAYÜZÜ (SADE SİYAH TEMA) ----
app.get('/', (req, res) => {
    res.send(`
    <!DOCTYPE html>
    <html lang="tr">
    <head>
        <meta charset="UTF-8">
        <title>Discord Matrix Sender</title>
        <style>
            body { background-color: #0b0c10; color: #c5c6c7; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; margin: 0; padding: 20px; }
            .container { max-width: 1100px; margin: 0 auto; display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
            .full-width { grid-column: 1 / -1; }
            .card { background: #1f2833; border: 1px solid #45f3ff22; padding: 20px; border-radius: 8px; box-shadow: 0 4px 15px rgba(0,0,0,0.5); }
            h2 { color: #45f3ff; margin-top: 0; font-weight: 400; border-bottom: 1px solid #2f3e46; padding-bottom: 8px; }
            textarea { width: 100%; height: 150px; background: #0b0c10; border: 1px solid #45f3ff55; color: #fff; padding: 10px; border-radius: 4px; box-sizing: border-box; resize: vertical; font-family: monospace; }
            input[type="text"], input[type="number"] { width: 100%; background: #0b0c10; border: 1px solid #45f3ff55; color: #fff; padding: 10px; border-radius: 4px; box-sizing: border-box; margin-bottom: 10px; }
            .btn { background: #45f3ff; color: #0b0c10; border: none; padding: 10px 20px; font-weight: bold; cursor: pointer; border-radius: 4px; transition: 0.3s; }
            .btn:hover { background: #1f2833; color: #45f3ff; border: 1px solid #45f3ff; }
            .btn-danger { background: #ff4757; color: white; }
            .btn-danger:hover { background: #0b0c10; color: #ff4757; border: 1px solid #ff4757; }
            table { width: 100%; border-collapse: collapse; margin-top: 10px; background: #0b0c10; }
            th, td { border: 1px solid #2f3e46; padding: 10px; text-align: left; }
            th { background: #1f2833; color: #45f3ff; }
            tr.selected { background: #45f3ff22; border-left: 4px solid #45f3ff; }
            .status-bar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px; }
            .badge { padding: 5px 10px; border-radius: 4px; font-weight: bold; }
            .badge-success { background: #2ed573; color: #fff; }
            .badge-danger { background: #ff4757; color: #fff; }
            .hint { font-size: 12px; color: #888; margin-top: -5px; margin-bottom: 10px; }
        </style>
    </head>
    <body>

    <div style="max-width: 1100px; margin: 0 auto;">
        <div class="card status-bar">
            <div>
                <span style="font-size: 20px; font-weight: bold; color: #45f3ff;">DISCORD REVOLUTION SENDER</span>
                <span style="margin-left: 20px;">Durum: <span id="statusBadge" class="badge badge-danger">DURDURULDU</span></span>
            </div>
            <div>
                <button class="btn" id="startBtn" onclick="startBot()">BAŞLAT</button>
                <button class="btn btn-danger" id="stopBtn" onclick="stopBot()">DURDUR</button>
            </div>
        </div>
    </div>

    <div class="container">
        <div class="card">
            <h2>Hız, Etiket & Manuel Giriş</h2>
            <label>Mesaj Atma Hızı (Milisaniye - Örn: 5000 = 5 Saniye):</label>
            <input type="number" id="botSpeed" value="5000">
            
            <label>Prefix Etiketleyici (Örn: @everyone veya <@ID>):</label>
            <input type="text" id="botPrefix" placeholder="Boş bırakırsanız etiket atmaz">
            
            <label>Manuel Hedef Kanal / Grup ID Gir (Otomatik listeden seçmek istemiyorsan):</label>
            <input type="text" id="manualTarget" placeholder="Kanal veya Grup ID" oninput="setManualTarget(this.value)">
            <p class="hint">Buraya ID yazarsanız alttaki tablodan seçim yapmanıza gerek kalmaz, direkt buraya atar.</p>
        </div>

        <div class="card">
            <h2>Hedef Kanallar / Gruplar</h2>
            <button class="btn" onclick="fetchTargets()">Kanal ve Grupları Yenile</button>
            <div style="max-height: 200px; overflow-y: auto; margin-top:10px;">
                <table>
                    <thead>
                        <tr><th>Tür / Adı</th><th>ID</th></tr>
                    </thead>
                    <tbody id="targetTableBody">
                        <tr><td colspan="2" style="text-align:center;">Veri yok. Önce token ekleyip yenileyin.</td></tr>
                    </tbody>
                </table>
            </div>
        </div>

        <div class="card">
            <h2>Token Havuzu (Her satıra 1 Token)</h2>
            <textarea id="tokenArea" placeholder="Tokenleri buraya alt alta yapıştırın..."></textarea>
            <button class="btn" style="margin-top:10px;" onclick="saveTokens()">Token Havuzunu Kaydet</button>
        </div>

        <div class="card">
            <h2>Mesaj Havuzu (Her satıra 1 Mesaj)</h2>
            <textarea id="messageArea" placeholder="Mesajları buraya alt alta yazın..."></textarea>
            <button class="btn" style="margin-top:10px;" onclick="saveMessages()">Mesaj Havuzunu Kaydet</button>
        </div>
    </div>

    <script>
        let selectedTargetId = "";

        async function init() {
            const res = await fetch('/api/data');
            const data = await res.json();
            
            document.getElementById('tokenArea').value = data.tokens.join('\\n');
            document.getElementById('messageArea').value = data.messages.join('\\n');
            document.getElementById('botPrefix').value = data.prefix || '';
            
            if (data.selectedTarget) {
                selectedTargetId = data.selectedTarget;
                document.getElementById('manualTarget').value = data.selectedTarget;
            }
            
            checkStatus();
        }

        async function checkStatus() {
            const res = await fetch('/api/status');
            const data = await res.json();
            const badge = document.getElementById('statusBadge');
            if (data.isRunning) {
                badge.className = "badge badge-success";
                badge.innerText = "ÇALIŞIYOR (7/24)";
            } else {
                badge.className = "badge badge-danger";
                badge.innerText = "DURDURULDU";
            }
        }

        async function saveTokens() {
            const tokens = document.getElementById('tokenArea').value.split('\\n').filter(t => t.trim() !== '');
            await fetch('/api/save', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({ tokens })
            });
            alert('Token havuzu başarıyla kalıcı olarak kaydedildi.');
        }

        async function saveMessages() {
            const messages = document.getElementById('messageArea').value.split('\\n').filter(m => m.trim() !== '');
            const prefix = document.getElementById('botPrefix').value;
            await fetch('/api/save', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({ messages, prefix })
            });
            alert('Mesaj havuzu ve prefix başarıyla kalıcı olarak kaydedildi.');
        }

        async function setManualTarget(val) {
            selectedTargetId = val.trim();
            await fetch('/api/save', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({ selectedTarget: selectedTargetId })
            });
        }

        async function fetchTargets() {
            const tbody = document.getElementById('targetTableBody');
            tbody.innerHTML = '<tr><td colspan="2" style="text-align:center;">Yükleniyor...</td></tr>';
            
            const res = await fetch('/api/fetch-targets');
            const targets = await res.json();
            
            tbody.innerHTML = '';
            if(targets.length === 0) {
                tbody.innerHTML = '<tr><td colspan="2" style="text-align:center;">Aktif kanal/grup bulunamadı. Tokenleri kontrol edin.</td></tr>';
                return;
            }

            targets.forEach(t => {
                const tr = document.createElement('tr');
                tr.id = "target-" + t.id;
                if(t.id === selectedTargetId) tr.className = "selected";
                
                tr.onclick = async () => {
                    document.querySelectorAll('tr').forEach(r => r.classList.remove('selected'));
                    tr.className = "selected";
                    selectedTargetId = t.id;
                    document.getElementById('manualTarget').value = t.id;
                    
                    // Eğer sunucuysa alt kanalları da listelemek için genişletilebilir
                    if(t.type === 'guild') {
                        const cRes = await fetch('/api/fetch-channels/' + t.id);
                        const channels = await cRes.json();
                        if(channels.length > 0) {
                            alert('Bu bir sunucudur. Alt kanalları otomatik listeye ekleniyor veya direkt manuel kısımdan alt kanal ID girebilirsiniz.');
                        }
                    }
                    
                    await fetch('/api/save', {
                        method: 'POST',
                        headers: {'Content-Type': 'application/json'},
                        body: JSON.stringify({ selectedTarget: selectedTargetId })
                    });
                };

                tr.innerHTML = \`<td>\${t.name}</td><td>\${t.id}</td>\`;
                tbody.appendChild(tr);
            });
        }

        async function startBot() {
            const speed = document.getElementById('botSpeed').value;
            const prefix = document.getElementById('botPrefix').value;
            
            // Son verileri de güncelle
            await fetch('/api/save', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({ prefix, selectedTarget: selectedTargetId })
            });

            await fetch('/api/start', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({ speed })
            });
            setTimeout(checkStatus, 500);
        }

        async function stopBot() {
            await fetch('/api/stop', { method: 'POST' });
            setTimeout(checkStatus, 500);
        }

        window.onload = init;
    </script>
    </body>
    </html>
    `);
});

app.listen(PORT, () => {
    console.log(`Sunucu ${PORT} portunda aktif.`);
});