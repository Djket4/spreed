/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

const room = vi.hoisted(() => ({ token: 'room-a' }))
const sig = vi.hoisted(() => ({ getSessionId: () => 'me', doSend: vi.fn(), on: vi.fn(), off: vi.fn() }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn() }))
vi.mock('@nextcloud/router', () => ({ generateOcsUrl: (u) => u }))
vi.mock('../../../store/index.js', () => ({ default: { getters: {} } }))
vi.mock('../../../stores/actor.ts', () => ({ useActorStore: () => ({}) }))
vi.mock('../../../stores/token.ts', () => ({ useTokenStore: () => ({ token: room.token }) }))
vi.mock('../../../utils/calllog.js', () => ({ calllog: vi.fn() }))
vi.mock('../../../utils/k4log.js', () => ({ k4log: vi.fn() }))
vi.mock('../../../utils/webrtc/index.js', () => ({
	beforeLeaveCall: {},
	callParticipantCollection: { callParticipantModels: [], get: () => null },
	k4drawSignaling: () => sig,
}))

import { openBoard, setGuestsDraw, state, watchCall } from './useDrawing.js'

describe('room changes reset board state (NAS_CLOUD#110 В6)', () => {
	afterEach(() => {
		vi.useRealTimers()
		vi.clearAllTimers()
	})

	it('clears synthetic room A board before the delayed old-room cleanup can be skipped', () => {
		vi.useFakeTimers()
		room.token = 'room-a'
		const stopA = watchCall()
		openBoard(1.5, { t: 'm', id: 123 })
		setGuestsDraw(false) // test-only room A restriction and board state
		stopA()

		// The opened board and background above are synthetic; no real room or call is used.
		room.token = 'room-b'
		const stopB = watchCall()

		expect(state.gd).toBe(true)
		expect(state.board).toBe(null)
		expect(state.bg).toBe(null)

		// The old 1.5s cleanup sees room B's watcher and skips leaveBoard.
		vi.advanceTimersByTime(1500)
		expect(state.board).toBe(null)
		expect(state.bg).toBe(null)
		stopB()
	})
})
