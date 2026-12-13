import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import axios, { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import api, { API_BASE_URL, tokenStorage } from '../../src/lib/api';

describe('API client & tokenStorage', () => {
    const originalAdapter = api.defaults.adapter;
    const originalLocation = globalThis.location;
    let assignedHref = '';

    beforeEach(() => {
        localStorage.clear();
        assignedHref = '';
        Object.defineProperty(globalThis, 'location', {
            configurable: true,
            value: {
                ...originalLocation,
                get href() {
                    return assignedHref;
                },
                set href(val: string) {
                    assignedHref = val;
                },
            },
        });
    });

    afterEach(() => {
        api.defaults.adapter = originalAdapter;
        Object.defineProperty(globalThis, 'location', {
            configurable: true,
            value: originalLocation,
        });
        vi.restoreAllMocks();
    });

    describe('tokenStorage', () => {
        it('stores, reads, and clears access & refresh tokens in localStorage', () => {
            expect(tokenStorage.getAccessToken()).toBeNull();
            expect(tokenStorage.getRefreshToken()).toBeNull();

            tokenStorage.setTokens('access-1', 'refresh-1');
            expect(tokenStorage.getAccessToken()).toBe('access-1');
            expect(tokenStorage.getRefreshToken()).toBe('refresh-1');

            tokenStorage.clearTokens();
            expect(tokenStorage.getAccessToken()).toBeNull();
            expect(tokenStorage.getRefreshToken()).toBeNull();
        });
    });

    describe('Request interceptor', () => {
        it('attaches Authorization Bearer header when access token is present', async () => {
            tokenStorage.setTokens('my-jwt-token', 'my-refresh');
            let capturedAuth: unknown;

            const mockAdapter: AxiosAdapter = async (config) => {
                capturedAuth = config.headers?.Authorization;
                return {
                    data: { success: true },
                    status: 200,
                    statusText: 'OK',
                    headers: {},
                    config,
                };
            };
            api.defaults.adapter = mockAdapter;

            await api.get('/auth/me');
            expect(capturedAuth).toBe('Bearer my-jwt-token');
        });
    });

    describe('Response interceptor (503 & 401 refresh)', () => {
        it('propagates 503 Service Unavailable without clearing tokens or redirecting to /login', async () => {
            tokenStorage.setTokens('access-valid', 'refresh-valid');
            const postSpy = vi.spyOn(axios, 'post');

            const adapter503: AxiosAdapter = async (config) => {
                throw new AxiosError(
                    'Service Unavailable',
                    'ERR_BAD_RESPONSE',
                    config,
                    undefined,
                    {
                        data: { success: false, message: 'Service temporarily unavailable' },
                        status: 503,
                        statusText: 'Service Unavailable',
                        headers: {},
                        config,
                    }
                );
            };
            api.defaults.adapter = adapter503;

            await expect(api.post('/auth/login', { email: 'a@b.com', password: 'pw' })).rejects.toMatchObject({
                response: {
                    status: 503,
                    data: { message: 'Service temporarily unavailable' },
                },
            });

            expect(postSpy).not.toHaveBeenCalled();
            expect(tokenStorage.getAccessToken()).toBe('access-valid');
            expect(assignedHref).toBe('');
        });

        it('clears tokens and redirects to /login on 401 when no refresh token exists', async () => {
            const adapter401: AxiosAdapter = async (config) => {
                throw new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, undefined, {
                    data: { success: false, message: 'Unauthorized' },
                    status: 401,
                    statusText: 'Unauthorized',
                    headers: {},
                    config,
                });
            };
            api.defaults.adapter = adapter401;

            await expect(api.get('/auth/me')).rejects.toBeDefined();
            expect(tokenStorage.getAccessToken()).toBeNull();
            expect(assignedHref).toBe('/login');
        });

        it('refreshes tokens on 401 and retries the original request', async () => {
            tokenStorage.setTokens('expired-access', 'valid-refresh');
            let callCount = 0;

            const adapterRefresh: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
                callCount += 1;
                if (callCount === 1) {
                    throw new AxiosError('Expired', 'ERR_BAD_REQUEST', config, undefined, {
                        data: { success: false, message: 'Token expired' },
                        status: 401,
                        statusText: 'Unauthorized',
                        headers: {},
                        config,
                    });
                }
                return {
                    data: { success: true, data: { id: 'u-1' } },
                    status: 200,
                    statusText: 'OK',
                    headers: {},
                    config,
                };
            };
            api.defaults.adapter = adapterRefresh;

            const postSpy = vi.spyOn(axios, 'post').mockResolvedValue({
                data: {
                    success: true,
                    data: {
                        accessToken: 'new-access-token',
                        refreshToken: 'new-refresh-token',
                    },
                },
            });

            const res = await api.get('/auth/me');

            expect(postSpy).toHaveBeenCalledWith(`${API_BASE_URL}/auth/refresh`, {
                refreshToken: 'valid-refresh',
            });
            expect(tokenStorage.getAccessToken()).toBe('new-access-token');
            expect(tokenStorage.getRefreshToken()).toBe('new-refresh-token');
            expect(res.data.data).toEqual({ id: 'u-1' });
        });

        it('clears tokens and redirects to /login if token refresh fails', async () => {
            tokenStorage.setTokens('expired-access', 'bad-refresh');

            api.defaults.adapter = async (config) => {
                throw new AxiosError('Expired', 'ERR_BAD_REQUEST', config, undefined, {
                    data: { success: false },
                    status: 401,
                    statusText: 'Unauthorized',
                    headers: {},
                    config,
                });
            };

            vi.spyOn(axios, 'post').mockRejectedValue(new Error('Refresh failed'));

            await expect(api.get('/auth/me')).rejects.toThrow('Refresh failed');
            expect(tokenStorage.getAccessToken()).toBeNull();
            expect(tokenStorage.getRefreshToken()).toBeNull();
            expect(assignedHref).toBe('/login');
        });
    });
});
