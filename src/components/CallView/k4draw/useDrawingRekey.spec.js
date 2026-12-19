/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sig = vi.hoisted(() => ({
	sessionId: 'me',
	handlers: {},
	getSessionId() { return this.sessionId },
	doSend: vi.fn(),
	on: vi.fn(function(event, handler) { this.handlers[event] = handler }),
	off: vi.fn(function(event) { delete this.handlers[event] }),
}))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn() }))
vi.mock('@nextcloud/router', () => ({ generateOcsUrl: (url) => url }))
vi.mock('../../../store/index.js', () => ({ default: { getters: {} } }))
vi.mock('../../../stores/actor.ts', () => ({ useActorStore: () => ({ actorType: 'users' }) }))
vi.mock('../../../stores/token.ts', () => ({ useTokenStore: () => ({ token: 'tok' }) }))
vi.mock('../../../utils/k4log.js', () => ({ k4log: vi.fn() }))
vi.mock('../../../utils/calllog.js', () => ({ calllog: vi.fn() }))
vi.mock('../../../utils/webrtc/index.js', () => ({
	beforeLeaveCall: {},
	callParticipantCollection: { callParticipantModels: [], get: () => null },
	k4drawSignaling: () => sig,
}))

import { canClearAll, clearAll, endShow, join, openBoard, requestCloseBoard, startShow, state, strokeEnd, strokeStart } from './useDrawing.js'

describe('k4draw owner after session replacement', () => {
	let leaveView

	beforeEach(() => {
		vi.useFakeTimers()
		sig.sessionId = 'me'
		sig.handlers = {}
		sig.doSend.mockClear()
		state.big = null
		state.board = null
	})

	afterEach(async () => {
		leaveView?.()
		leaveView = null
		vi.advanceTimersByTime(601)
		await requestCloseBoard()
		await endShow()
		vi.useRealTimers()
	})

	it('moves the self presenter and safely clears their own show after repeated rejoin', () => {
		startShow()
		state.big = 'me'
		const ready = (sessionId) => sig.handlers.k4drawScreenReady(sessionId)

		for (const sessionId of ['rejoined', 'rejoined-again']) {
			sig.sessionId = sessionId
			ready(sessionId)
			vi.advanceTimersByTime(34)
		}

		const show = window.__k4draw.shows.get(state.keys['rejoined-again'])
		expect(state.big).toBe('rejoined-again')
		expect(show.presenter).toBe('rejoined-again')
		expect(state.keys.me).toBe(show.k) // old mounted layer remains an alias
		expect(canClearAll(show)).toBe(true)

		const mark = strokeStart(show, 'marker', [0.1, 0.1], 0.5)
		strokeEnd(show, mark)
		expect(show.marks.size).toBe(1)
		clearAll(show)
		expect(show.marks.size).toBe(0)
	})

	it('moves the owner of their board on rekey without granting clear-all rights', async () => {
		openBoard(1.5)
		state.big = 'me'
		sig.sessionId = 'rejoined'
		vi.advanceTimersByTime(34)

		const show = window.__k4draw.shows.get(state.keys.rejoined)
		expect(state.board).toBe('rejoined')
		expect(state.big).toBe('rejoined')
		expect(show.presenter).toBe('rejoined')
		expect(canClearAll(show)).toBe(false)
		await requestCloseBoard()
	})

	it('keeps a rejoining viewer from claiming ownership or clearing the presenter show', () => {
		leaveView = join('owner')
		vi.advanceTimersByTime(0)
		sig.handlers.message({ type: 'k4draw', v: 1, from: 'owner', op: 'h', k: 'owner:1' })
		const show = window.__k4draw.shows.get('owner:1')
		sig.sessionId = 'viewer-rejoined'
		vi.advanceTimersByTime(34)

		expect(show.presenter).toBe('owner')
		expect(state.big).toBe('owner')
		expect(canClearAll(show)).toBe(false)
		clearAll(show)
		expect(sig.doSend.mock.calls.some(([message]) => message.message.data.op === 'Z')).toBe(false)
	})
})
