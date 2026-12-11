import { Duplex } from 'node:stream'
import { once } from 'node:events'

export async function exchange(server, request) {
  const chunks = []
  const socket = new Duplex({
    read() {},
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.from(chunk))
      callback()
    },
  })
  socket.setTimeout = () => socket
  socket.setNoDelay = () => socket
  socket.setKeepAlive = () => socket
  const done = once(socket, 'finish')
  server.emit('connection', socket)
  socket.push(request)
  await done
  socket.destroy()
  return Buffer.concat(chunks).toString('utf8')
}
