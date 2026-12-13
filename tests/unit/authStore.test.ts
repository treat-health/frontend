import { describe, it, expect, beforeEach, vi } from 'vitest';

const { mockApi, mockMfaService, mockEmailOtpService } = vi.hoisted(() => ({
    mockApi: {
        post: vi.fn(),
        get: vi.fn(),
    },
    mockMfaService: {
        verify: vi.fn(),
    },
    mockEmailOtpService: {
        verify: vi.fn(),
        resend: vi.fn(),
    },
}));

vi.mock('../../src/lib/api', async () => {
    const actual = await vi.importActual<typeof import('../../src/lib/api')>('../../src/lib/api');
    return {
        ...actual,
        default: mockApi,
    };
});

vi.mock('../../src/services/mfa.service', () => ({
    default: mockMfaService,
    emailOtpService: mockEmailOtpService,
}));

import { useAuthStore, type User } from '../../src/stores/authStore';
import { tokenStorage } from '../../src/lib/api';

const sampleUser: User = {
    id: 'user-1',
    email: 'client@treathealth.com',
    firstName: 'Alex',
    lastName: 'Rivera',
    phone: null,
    role: 'CLIENT',
    state: 'CA',
    isActive: true,
    accountStatus: 'ACTIVE',
    deletionRequestedAt: null,
    deletedAt: null,
    deletionReason: null,
    emailVerified: true,
    lastLoginAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
};

describe('useAuthStore', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        localStorage.clear();
        useAuthStore.setState({
            user: null,
            isAuthenticated: false,
            isLoading: false,
            error: null,
            mfaPending: false,
            mfaSetupPending: false,
            mfaToken: null,
            emailOtpPending: false,
        });
    });

    it('authenticates user and persists tokens on normal login', async () => {
        mockApi.post.mockResolvedValue({
            data: {
                success: true,
                data: {
                    user: sampleUser,
                    tokens: { accessToken: 'acc-1', refreshToken: 'ref-1' },
                },
            },
        });

        await useAuthStore.getState().login({ email: 'client@treathealth.com', password: 'Password!1' });

        const state = useAuthStore.getState();
        expect(state.isAuthenticated).toBe(true);
        expect(state.user).toEqual(sampleUser);
        expect(state.isLoading).toBe(false);
        expect(state.error).toBeNull();
        expect(tokenStorage.getAccessToken()).toBe('acc-1');
        expect(tokenStorage.getRefreshToken()).toBe('ref-1');
    });

    it('enters emailOtpPending state when login requires email OTP', async () => {
        mockApi.post.mockResolvedValue({
            data: {
                success: true,
                data: { requiresEmailOtp: true, mfaToken: 'otp-tok-1' },
            },
        });

        await useAuthStore.getState().login({ email: 'client@treathealth.com', password: 'Password!1' });

        const state = useAuthStore.getState();
        expect(state.emailOtpPending).toBe(true);
        expect(state.mfaToken).toBe('otp-tok-1');
        expect(state.isAuthenticated).toBe(false);
    });

    it('enters mfaPending state when login requires TOTP MFA', async () => {
        mockApi.post.mockResolvedValue({
            data: {
                success: true,
                data: { requiresMfa: true, mfaToken: 'mfa-tok-1' },
            },
        });

        await useAuthStore.getState().login({ email: 'client@treathealth.com', password: 'Password!1' });

        const state = useAuthStore.getState();
        expect(state.mfaPending).toBe(true);
        expect(state.mfaToken).toBe('mfa-tok-1');
        expect(state.isAuthenticated).toBe(false);
    });

    it('captures backend 503 Service Unavailable error message without crashing', async () => {
        mockApi.post.mockRejectedValue({
            response: {
                status: 503,
                data: { message: 'Service Unavailable: Backend starting up' },
            },
        });

        await expect(
            useAuthStore.getState().login({ email: 'client@treathealth.com', password: 'Password!1' })
        ).rejects.toThrow('Service Unavailable: Backend starting up');

        const state = useAuthStore.getState();
        expect(state.isAuthenticated).toBe(false);
        expect(state.isLoading).toBe(false);
        expect(state.error).toBe('Service Unavailable: Backend starting up');
    });

    it('verifies email OTP and transitions to authenticated or mfaPending', async () => {
        useAuthStore.setState({ emailOtpPending: true, mfaToken: 'otp-tok-1' });
        mockEmailOtpService.verify.mockResolvedValue({
            user: sampleUser,
            tokens: { accessToken: 'acc-otp', refreshToken: 'ref-otp' },
            mfaSetupRecommended: true,
        });

        const nudge = await useAuthStore.getState().verifyEmailOtp('123456');

        expect(nudge).toBe(true);
        expect(useAuthStore.getState().isAuthenticated).toBe(true);
        expect(useAuthStore.getState().emailOtpPending).toBe(false);
        expect(tokenStorage.getAccessToken()).toBe('acc-otp');

        // Transition to TOTP challenge if user already has MFA enabled
        useAuthStore.setState({ emailOtpPending: true, isAuthenticated: false, mfaToken: 'otp-tok-2' });
        mockEmailOtpService.verify.mockResolvedValue({
            requiresMfa: true,
            mfaToken: 'totp-tok-2',
        });

        await useAuthStore.getState().verifyEmailOtp('654321');
        expect(useAuthStore.getState().emailOtpPending).toBe(false);
        expect(useAuthStore.getState().mfaPending).toBe(true);
        expect(useAuthStore.getState().mfaToken).toBe('totp-tok-2');
    });

    it('verifies TOTP MFA code and authenticates user', async () => {
        useAuthStore.setState({ mfaPending: true, mfaToken: 'mfa-tok-1' });
        mockMfaService.verify.mockResolvedValue({
            user: sampleUser,
            tokens: { accessToken: 'acc-mfa', refreshToken: 'ref-mfa' },
        });

        await useAuthStore.getState().verifyMfa('112233');

        expect(mockMfaService.verify).toHaveBeenCalledWith('mfa-tok-1', '112233');
        expect(useAuthStore.getState().isAuthenticated).toBe(true);
        expect(useAuthStore.getState().mfaPending).toBe(false);
        expect(tokenStorage.getAccessToken()).toBe('acc-mfa');
    });

    it('clears tokens and resets user state on logout even if API call fails', async () => {
        tokenStorage.setTokens('acc-1', 'ref-1');
        useAuthStore.setState({ user: sampleUser, isAuthenticated: true });
        mockApi.post.mockRejectedValue(new Error('503 Service Unavailable'));

        await useAuthStore.getState().logout();

        expect(tokenStorage.getAccessToken()).toBeNull();
        expect(useAuthStore.getState().user).toBeNull();
        expect(useAuthStore.getState().isAuthenticated).toBe(false);
    });

    it('checkAuth fetches /auth/me when token exists and clears auth on failure', async () => {
        await useAuthStore.getState().checkAuth();
        expect(mockApi.get).not.toHaveBeenCalled();

        tokenStorage.setTokens('acc-1', 'ref-1');
        mockApi.get.mockResolvedValue({ data: { success: true, data: sampleUser } });
        await useAuthStore.getState().checkAuth();
        expect(useAuthStore.getState().isAuthenticated).toBe(true);
        expect(useAuthStore.getState().user).toEqual(sampleUser);

        mockApi.get.mockRejectedValue(new Error('503 Service Unavailable'));
        await useAuthStore.getState().checkAuth();
        expect(useAuthStore.getState().isAuthenticated).toBe(false);
        expect(useAuthStore.getState().user).toBeNull();
        expect(tokenStorage.getAccessToken()).toBeNull();
    });
});
