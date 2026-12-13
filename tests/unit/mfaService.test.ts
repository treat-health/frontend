import { describe, it, expect, beforeEach, vi } from 'vitest';

const { mockApi } = vi.hoisted(() => ({
    mockApi: {
        get: vi.fn(),
        post: vi.fn(),
        put: vi.fn(),
    },
}));

vi.mock('../../src/lib/api', () => ({
    default: mockApi,
}));

import mfaService, { emailOtpService } from '../../src/services/mfa.service';

describe('mfaService & emailOtpService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('fetches MFA status via GET /auth/mfa/status', async () => {
        mockApi.get.mockResolvedValue({ data: { success: true, data: { isMfaEnabled: true } } });

        const result = await mfaService.getStatus();
        expect(mockApi.get).toHaveBeenCalledWith('/auth/mfa/status');
        expect(result).toEqual({ isMfaEnabled: true });
    });

    it('passes mfaToken Authorization header to setup and enable when provided', async () => {
        mockApi.post.mockResolvedValue({
            data: { success: true, data: { qrCodeDataUrl: 'data:...', manualCode: 'ABC' } },
        });

        await mfaService.setup('mfa-tok-1');
        expect(mockApi.post).toHaveBeenCalledWith('/auth/mfa/setup', undefined, {
            headers: { Authorization: 'Bearer mfa-tok-1' },
        });

        await mfaService.enable('123456', 'mfa-tok-1');
        expect(mockApi.post).toHaveBeenCalledWith(
            '/auth/mfa/enable',
            { code: '123456' },
            { headers: { Authorization: 'Bearer mfa-tok-1' } }
        );
    });

    it('verifies MFA code via POST /auth/mfa/verify', async () => {
        mockApi.post.mockResolvedValue({
            data: {
                success: true,
                data: { user: { id: 'u-1' }, tokens: { accessToken: 'a', refreshToken: 'r' } },
            },
        });

        const res = await mfaService.verify('mfa-tok', '654321');
        expect(mockApi.post).toHaveBeenCalledWith('/auth/mfa/verify', {
            mfaToken: 'mfa-tok',
            code: '654321',
        });
        expect(res.tokens.accessToken).toBe('a');
    });

    it('verifies and resends Email OTP codes', async () => {
        mockApi.post.mockResolvedValue({
            data: { success: true, data: { requiresMfa: false, tokens: { accessToken: 'a', refreshToken: 'r' } } },
        });

        const verifyRes = await emailOtpService.verify('otp-tok', '111222');
        expect(mockApi.post).toHaveBeenCalledWith('/auth/email-otp/verify', {
            mfaToken: 'otp-tok',
            code: '111222',
        });
        expect(verifyRes.requiresMfa).toBe(false);

        await emailOtpService.resend('otp-tok');
        expect(mockApi.post).toHaveBeenCalledWith('/auth/email-otp/resend', { mfaToken: 'otp-tok' });
    });
});
