import { EventEmitter } from 'node:events';
import type { Socket } from 'socket.io-client';
import { describe, expect, it, vi } from 'vitest';
import { maintainSessionRoom } from '../../src/lib/sessionRoomSocket';

function createSocket(connected: boolean) {
    const events = new EventEmitter();
    return {
        connected,
        on: events.on.bind(events),
        off: events.off.bind(events),
        emit: vi.fn(),
        reconnect() {
            this.connected = true;
            events.emit('connect');
        },
    };
}

describe('session room membership', () => {
    it('rejoins after reconnect so hand state can reach the session again', () => {
        const socket = createSocket(true);
        const leave = maintainSessionRoom(socket as unknown as Socket, 'session-1');
        expect(socket.emit).toHaveBeenCalledWith('webrtc:join', { roomId: 'video:session-1' });
        socket.connected = false;
        socket.reconnect();
        expect(socket.emit).toHaveBeenCalledTimes(2);
        leave();
        expect(socket.emit).toHaveBeenLastCalledWith('webrtc:leave', { roomId: 'video:session-1' });
        socket.emit.mockClear();
        socket.reconnect();
        expect(socket.emit).not.toHaveBeenCalled();
    });

    it('waits for connection and does not buffer stale joins or leaves', () => {
        const socket = createSocket(false);
        const leave = maintainSessionRoom(socket as unknown as Socket, 'old-session');
        expect(socket.emit).not.toHaveBeenCalled();
        leave();
        socket.reconnect();
        expect(socket.emit).not.toHaveBeenCalled();
    });

    it('joins when an initially disconnected socket first connects', () => {
        const socket = createSocket(false);
        const leave = maintainSessionRoom(socket as unknown as Socket, 'session-2');
        socket.reconnect();
        expect(socket.emit).toHaveBeenCalledExactlyOnceWith('webrtc:join', { roomId: 'video:session-2' });
        socket.connected = false;
        leave();
        expect(socket.emit).toHaveBeenCalledTimes(1);
    });
});
