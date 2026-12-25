/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import axios from '@nextcloud/axios'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import Signaling from './signaling.js'

describe('call signaling keepalive', () => {
	beforeEach(() => {
		vi.useFakeTimers()
		vi.stubGlobal('WebSocket', { OPEN: 1 })
	})
	afterEach(() => {
		vi.clearAllTimers()
		vi.useRealTimers()
		vi.unstubAllGlobals()
	})
	test('sends only after idle, while authenticated and in a call, and stops on replacement', () => {
		const socket = { readyState: 1, send: vi.fn() }
		const signal = Object.create(Signaling.Standalone.prototype)
		Object.assign(signal, { socket, connected: true, sessionId: 'sid', currentCallToken: 'call', _k4LastSendAt: Date.now() })
		signal._k4ScheduleKeepalive(socket)
		vi.advanceTimersByTime(14999)
		expect(socket.send).not.toHaveBeenCalled()
		vi.advanceTimersByTime(1)
		expect(JSON.parse(socket.send.mock.calls[0][0])).toEqual({ type: 'message', message: { recipient: { type: 'session', sessionid: 'sid' }, data: { type: 'k4Keepalive' } } })
		signal.currentCallToken = null
		vi.advanceTimersByTime(18000)
		expect(socket.send).toHaveBeenCalledTimes(1)
		signal.socket = {}
		vi.advanceTimersByTime(3000)
		expect(vi.getTimerCount()).toBe(0)
	})
	test('does not send on closed or unauthenticated sockets and stops after disconnect', () => {
		const socket = { readyState: 0, send: vi.fn(), close: vi.fn() }
		const signal = Object.create(Signaling.Standalone.prototype)
		Object.assign(signal, { socket, connected: false, sessionId: '', currentCallToken: 'call', _k4LastSendAt: Date.now(), _trigger: vi.fn(), sendBye: vi.fn() })
		signal._k4ScheduleKeepalive(socket)
		vi.advanceTimersByTime(18000)
		socket.readyState = 1
		vi.advanceTimersByTime(18000)
		expect(socket.send).not.toHaveBeenCalled()
		signal.disconnect()
		vi.advanceTimersByTime(18000)
		expect(socket.send).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
	})
	test('starts after joining a call long after the socket opened', async () => {
		const signal = new Signaling.Base({ helloAuthParams: {} })
		Object.setPrototypeOf(signal, Signaling.Standalone.prototype)
		const socket = { readyState: 1, send: vi.fn() }
		Object.assign(signal, { socket, connected: true, signalingRoomJoined: 'call', sessionId: 'sid', _k4LastSendAt: Date.now(), _joinCallSuccess: vi.fn() })
		vi.spyOn(axios, 'post').mockResolvedValueOnce({})
		vi.advanceTimersByTime(6000)
		expect(vi.getTimerCount()).toBe(0)
		await signal.joinCall('call', 1, false, false, [])
		vi.advanceTimersByTime(9000)
		expect(socket.send).toHaveBeenCalledOnce()
		signal._resetCurrentCallParameters()
		vi.advanceTimersByTime(18000)
		expect(socket.send).toHaveBeenCalledOnce()
		vi.restoreAllMocks()
	})
})
