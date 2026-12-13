import type { Socket } from 'socket.io-client';

/** Socket.IO drops room membership on disconnect, independently of video. */
export function maintainSessionRoom(socket: Socket, sessionId: string) {
    const roomId = `video:${sessionId}`;
    const joinRoom = () => socket.emit('webrtc:join', { roomId });

    socket.on('connect', joinRoom);
    if (socket.connected) joinRoom();

    return () => {
        socket.off('connect', joinRoom);
        // Do not buffer a leave that could remove a later session membership.
        if (socket.connected) socket.emit('webrtc:leave', { roomId });
    };
}
