/** Local synthetic test edge only. Never used by production entrypoints. */
import net from 'node:net';
import tls from 'node:tls';
import assert from 'node:assert/strict';
export async function createPortalPostgresTlsRelay({ upstream, key, cert }) {
  assert.equal(upstream.hostname, '127.0.0.1');
  assert.match(upstream.pathname, /^\/ocs_test_\d+_[a-f0-9]{10}$/);
  const sockets = new Set(); const secureContext = tls.createSecureContext({ key, cert });
  let handshakes = 0;
  const server = net.createServer(socket => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    let received = Buffer.alloc(0);
    const negotiate = data => {
      received = Buffer.concat([received, data]); if (received.length < 8) return;
      socket.removeListener('data', negotiate);
      if (received.length !== 8 || received.readInt32BE(0) !== 8 || received.readInt32BE(4) !== 80877103) { socket.destroy(); return; }
      socket.write('S');
      const encrypted = new tls.TLSSocket(socket, { isServer: true, secureContext });
      sockets.add(encrypted); encrypted.on('close', () => sockets.delete(encrypted));
      encrypted.on('error', () => encrypted.destroy());
      encrypted.once('secure', () => {
        handshakes += 1;
        const target = net.connect({ host: upstream.hostname, port: Number(upstream.port) });
        sockets.add(target); target.on('close', () => sockets.delete(target));
        target.on('error', () => { target.destroy(); encrypted.destroy(); });
        encrypted.on('close', () => target.destroy()); target.on('close', () => encrypted.destroy());
        encrypted.pipe(target); target.pipe(encrypted);
      });
    };
    socket.on('data', negotiate);
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, get handshakes() { return handshakes; }, async close() { for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve)); } };
}
