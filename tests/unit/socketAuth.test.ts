import { afterEach, describe, expect, it, vi } from 'vitest';

const { mockIo, getAccessToken, fakeSocket } = vi.hoisted(() => ({
    mockIo: vi.fn(),
    getAccessToken: vi.fn(),
    fakeSocket: { on: vi.fn(), disconnect: vi.fn(), connected: true },
}));

vi.mock('socket.io-client', () => ({ io: mockIo }));
vi.mock('../../src/lib/api', () => ({ tokenStorage: { getAccessToken } }));

import { connectSocket, disconnectSocket } from '../../src/lib/socket';

afterEach(() => disconnectSocket());

describe('socket authentication', () => {
    it('uses the refreshed access token when reconnecting', () => {
        mockIo.mockReturnValue(fakeSocket);
        getAccessToken.mockReturnValue('initial-token');
        connectSocket();
        const authenticate = mockIo.mock.calls[0][1].auth;
        const handshake = vi.fn();
        authenticate(handshake);
        expect(handshake).toHaveBeenLastCalledWith({ token: 'initial-token' });
        getAccessToken.mockReturnValue('refreshed-token');
        authenticate(handshake);
        expect(handshake).toHaveBeenLastCalledWith({ token: 'refreshed-token' });
    });
});
