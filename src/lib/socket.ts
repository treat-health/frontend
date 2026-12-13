import { io, Socket } from 'socket.io-client';
import { tokenStorage } from './api';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000/api';

function getDefaultSocketUrl() {
    try {
        const apiUrl = new URL(API_BASE_URL);
        return apiUrl.origin;
    } catch {
        return 'http://localhost:3000';
    }
}

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || getDefaultSocketUrl();

let socket: Socket | null = null;

/**
 * Socket event types
 */
export interface MessageData {
    id: string;
    conversationId: string;
    senderId: string;
    content: string;
    contentType: 'TEXT' | 'FILE' | 'IMAGE';
    attachmentUrl?: string;
    attachmentName?: string;
    attachmentSize?: number;
    attachmentType?: string;
    replyToId?: string;
    createdAt: string;
    sender: {
        id: string;
        firstName: string;
        lastName: string;
    };
}

export interface TypingEvent {
    conversationId: string;
    userId: string;
}

export interface ReadReceiptEvent {
    conversationId: string;
    userId: string;
    readAt: string;
}

export interface UserStatusEvent {
    userId: string;
}

/**
 * Socket event handlers type
 */
export interface SocketEventHandlers {
    onMessageNew?: (message: MessageData) => void;
    onMessageSent?: (data: { messageId: string; tempId: string }) => void;
    onMessageError?: (data: { error: string, tempId?: string }) => void;
    onMessageEdited?: (message: MessageData) => void;
    onMessageDeleted?: (data: { messageId: string }) => void;
    onConversationRead?: (data: ReadReceiptEvent) => void;
    onTypingStart?: (data: TypingEvent) => void;
    onTypingStop?: (data: TypingEvent) => void;
    onUserOnline?: (data: UserStatusEvent) => void;
    onUserOffline?: (data: UserStatusEvent) => void;
    onUsersOnlineList?: (userIds: string[]) => void;
    onConversationDeactivated?: (data: { conversationId: string }) => void;
    onConnect?: () => void;
    onDisconnect?: () => void;
    onError?: (error: Error) => void;
}

let eventHandlers: SocketEventHandlers = {};
let connectErrorCount = 0;

/**
 * Initialize socket connection with JWT auth
 */
export function connectSocket(handlers?: SocketEventHandlers): Socket | null {
    const token = tokenStorage.getAccessToken();

    if (!token) {
        console.warn('[Socket] No auth token available');
        return null;
    }

    if (socket) {
        console.log('[Socket] Instance exists');
        if (handlers) {
            updateSocketHandlers(handlers);
        }
        if (!socket.connected) {
            socket.connect();
        }
        return socket;
    }

    // Store handlers
    if (handlers) {
        eventHandlers = { ...eventHandlers, ...handlers };
    }

    // Create socket connection
    socket = io(SOCKET_URL, {
        // Read the latest token on every handshake, including automatic reconnects.
        // HTTP requests may have refreshed it since this socket was created.
        auth: (authenticate) => authenticate({ token: tokenStorage.getAccessToken() }),
        transports: ['polling', 'websocket'], // Default order is safer for VPS Nginx reverse proxies
        reconnection: true,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000,
        randomizationFactor: 0.5,
    });

    // Connection events
    socket.on('connect', () => {
        console.log('[Socket] Connected');
        connectErrorCount = 0; // Reset on successful connection
        eventHandlers.onConnect?.();
    });

    socket.on('disconnect', (reason) => {
        console.log('[Socket] Disconnected:', reason);
        eventHandlers.onDisconnect?.();
    });

    socket.on('connect_error', (error) => {
        console.error('[Socket] Connection error:', error.message);
        connectErrorCount++;
        // We DO NOT destroy the socket here. Socket.io will automatically 
        // backoff and keep retrying natively. Destroying it means it never recovers 
        // without a hard browser refresh if the VPS restarts or internet drops.
        eventHandlers.onError?.(error);
    });

    // Message events
    socket.on('message:new', (message: MessageData) => {
        eventHandlers.onMessageNew?.(message);
    });

    socket.on('message:sent', (data: { messageId: string; tempId: string }) => {
        eventHandlers.onMessageSent?.(data);
    });

    socket.on('message:error', (data: { error: string; tempId?: string }) => {
        eventHandlers.onMessageError?.(data);
    });

    socket.on('message:edited', (message: MessageData) => {
        eventHandlers.onMessageEdited?.(message);
    });

    socket.on('message:deleted', (data: { messageId: string }) => {
        eventHandlers.onMessageDeleted?.(data);
    });

    // Typing events
    socket.on('typing:start', (data: TypingEvent) => {
        eventHandlers.onTypingStart?.(data);
    });

    socket.on('typing:stop', (data: TypingEvent) => {
        eventHandlers.onTypingStop?.(data);
    });

    // Read receipt events
    socket.on('conversation:read', (data: ReadReceiptEvent) => {
        eventHandlers.onConversationRead?.(data);
    });

    // User status events
    socket.on('user:online', (data: UserStatusEvent) => {
        eventHandlers.onUserOnline?.(data);
    });

    socket.on('user:offline', (data: UserStatusEvent) => {
        eventHandlers.onUserOffline?.(data);
    });

    socket.on('users:online:list', (userIds: string[]) => {
        eventHandlers.onUsersOnlineList?.(userIds);
    });

    socket.on('conversation:deactivated', (data: { conversationId: string }) => {
        eventHandlers.onConversationDeactivated?.(data);
    });

    return socket;
}

/**
 * Disconnect socket
 */
export function disconnectSocket(): void {
    if (socket) {
        socket.disconnect();
        socket = null;
    }
}

/**
 * Get current socket instance
 */
export function getSocket(): Socket | null {
    return socket;
}

/**
 * Check if socket is connected
 */
export function isSocketConnected(): boolean {
    return socket?.connected ?? false;
}

/**
 * Join a conversation room
 */
export function joinConversation(conversationId: string): void {
    socket?.emit('conversation:join', conversationId);
}

/**
 * Leave a conversation room
 */
export function leaveConversation(conversationId: string): void {
    socket?.emit('conversation:leave', conversationId);
}

/**
 * Send a message
 */
export function sendMessage(data: {
    conversationId: string;
    content: string;
    contentType?: 'TEXT' | 'FILE' | 'IMAGE';
    attachmentUrl?: string;
    attachmentName?: string;
    attachmentSize?: number;
    attachmentType?: string;
    replyToId?: string;
    tempId?: string;
}): void {
    socket?.emit('message:send', {
        conversationId: data.conversationId,
        content: data.content,
        contentType: data.contentType || 'TEXT',
        attachmentUrl: data.attachmentUrl,
        attachmentName: data.attachmentName,
        attachmentSize: data.attachmentSize,
        attachmentType: data.attachmentType,
        replyToId: data.replyToId,
        tempId: data.tempId,
    });
}

/**
 * Edit a message
 */
export function editMessage(messageId: string, content: string): void {
    socket?.emit('message:edit', { messageId, content });
}

/**
 * Delete a message
 */
export function deleteMessage(messageId: string, conversationId: string): void {
    socket?.emit('message:delete', { messageId, conversationId });
}

/**
 * Mark conversation as read
 */
export function markConversationRead(conversationId: string): void {
    socket?.emit('conversation:read', conversationId);
}

/**
 * Start typing indicator
 */
export function startTyping(conversationId: string): void {
    socket?.emit('typing:start', conversationId);
}

/**
 * Stop typing indicator
 */
export function stopTyping(conversationId: string): void {
    socket?.emit('typing:stop', conversationId);
}

/**
 * Query user presence
 */
export function queryPresence(userIds: string[]): void {
    socket?.emit('presence:query', userIds);
}

/**
 * Update event handlers
 */
export function updateSocketHandlers(handlers: Partial<SocketEventHandlers>): void {
    eventHandlers = { ...eventHandlers, ...handlers };
}
