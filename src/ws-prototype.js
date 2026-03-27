const WebSocket = require('ws');
const wss = new WebSocket.Server({ port: 3001 });
wss.on('connection', (s) => s.on('message', (m) => console.log('loc', m)));
