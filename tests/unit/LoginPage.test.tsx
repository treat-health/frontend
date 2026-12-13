import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const { mockToast, mockNavigate, mockMfaService, mockApi } = vi.hoisted(() => ({
    mockToast: Object.assign(vi.fn(), {
        success: vi.fn(),
        error: vi.fn(),
        dismiss: vi.fn(),
    }),
    mockNavigate: vi.fn(),
    mockMfaService: {
        setup: vi.fn(),
        enable: vi.fn(),
        verify: vi.fn(),
    },
    mockApi: {
        post: vi.fn(),
        get: vi.fn(),
    },
}));

vi.mock('react-hot-toast', () => ({
    default: mockToast,
    Toaster: () => null,
}));

vi.mock('react-router-dom', async () => {
    const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
    return {
        ...actual,
        useNavigate: () => mockNavigate,
    };
});

vi.mock('../../src/services/mfa.service', () => ({
    default: mockMfaService,
    emailOtpService: {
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

import LoginPage from '../../src/pages/auth/LoginPage';
import { useAuthStore } from '../../src/stores/authStore';

function renderLoginPage(initialEntry = '/login') {
    return render(
        <MemoryRouter initialEntries={[initialEntry]}>
            <Routes>
                <Route path="/login" element={<LoginPage />} />
                <Route path="/forgot-password" element={<div>Forgot Password</div>} />
            </Routes>
        </MemoryRouter>
    );
}

describe('LoginPage', () => {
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

    it('renders email, password inputs and sign in button', () => {
        renderLoginPage();

        expect(screen.getByRole('heading', { name: /welcome back/i })).toBeInTheDocument();
        expect(screen.getByLabelText(/email address/i)).toBeInTheDocument();
        expect(screen.getByLabelText(/password/i)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /sign in/i })).toBeInTheDocument();
    });

    it('submits credentials and navigates to /dashboard on successful login', async () => {
        const user = userEvent.setup();
        mockApi.post.mockResolvedValue({
            data: {
                success: true,
                data: {
                    user: {
                        id: 'u-1',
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
                        createdAt: '2026-01-01T00:00:00Z',
                    },
                    tokens: { accessToken: 'acc-1', refreshToken: 'ref-1' },
                },
            },
        });

        renderLoginPage('/login?returnTo=/sessions');

        await user.type(screen.getByLabelText(/email address/i), 'client@treathealth.com');
        await user.type(screen.getByLabelText(/password/i), 'ValidPassword!1');
        await user.click(screen.getByRole('button', { name: /sign in/i }));

        await waitFor(() => {
            expect(mockNavigate).toHaveBeenCalledWith('/sessions');
        });
        expect(mockToast.success).toHaveBeenCalledWith('Welcome back!');
    });

    it('displays error banner and toast when backend returns 503 Service Unavailable', async () => {
        const user = userEvent.setup();
        mockApi.post.mockRejectedValue({
            response: {
                status: 503,
                data: { message: 'Service Unavailable' },
            },
        });

        renderLoginPage();

        await user.type(screen.getByLabelText(/email address/i), 'client@treathealth.com');
        await user.type(screen.getByLabelText(/password/i), 'ValidPassword!1');
        await user.click(screen.getByRole('button', { name: /sign in/i }));

        await waitFor(() => {
            expect(screen.getByText('Service Unavailable')).toBeInTheDocument();
        });
        expect(mockToast.error).toHaveBeenCalledWith('Service Unavailable');
        expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('renders Email OTP verification view when emailOtpPending is active', async () => {
        const user = userEvent.setup();
        const verifyOtpSpy = vi.fn().mockResolvedValue(false);
        useAuthStore.setState({
            emailOtpPending: true,
            mfaToken: 'otp-tok-1',
            verifyEmailOtp: verifyOtpSpy,
        });

        renderLoginPage();

        expect(screen.getByRole('heading', { name: /check your email/i })).toBeInTheDocument();
        const verifyBtn = screen.getByRole('button', { name: /verify code/i });
        expect(verifyBtn).toBeDisabled();

        for (let i = 0; i < 6; i++) {
            const input = document.getElementById(`email-otp-digit-${i}`) as HTMLInputElement;
            await user.type(input, String(i + 1));
        }

        await waitFor(() => {
            expect(verifyOtpSpy).toHaveBeenCalledWith('123456');
        });
    });

    it('renders MFA Challenge view when mfaPending is active and allows going back to login', async () => {
        const user = userEvent.setup();
        const verifyMfaSpy = vi.fn().mockResolvedValue(undefined);
        useAuthStore.setState({
            mfaPending: true,
            mfaToken: 'mfa-tok-1',
            verifyMfa: verifyMfaSpy,
        });

        renderLoginPage();

        expect(screen.getByRole('heading', { name: /two-factor authentication/i })).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: /back to login/i }));
        expect(useAuthStore.getState().mfaPending).toBe(false);
    });

    it('loads QR code during mandatory MFA setup step', async () => {
        mockMfaService.setup.mockResolvedValue({
            qrCodeDataUrl: 'data:image/png;base64,fakeqr',
            manualCode: 'MANUAL-CODE-1234',
        });
        useAuthStore.setState({
            mfaSetupPending: true,
            mfaToken: 'setup-tok-1',
        });

        renderLoginPage();

        expect(screen.getByRole('heading', { name: /action required/i })).toBeInTheDocument();

        await waitFor(() => {
            expect(screen.getByAltText('MFA QR Code')).toHaveAttribute(
                'src',
                'data:image/png;base64,fakeqr'
            );
        });
        expect(screen.getByText('MANUAL-CODE-1234')).toBeInTheDocument();
    });
});
