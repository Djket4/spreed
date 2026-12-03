/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
// ket4tec (NAS_CLOUD#110 В3): участник входит посреди живого штриха.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sig = vi.hoisted(() => ({ getSessionId: () => 'me', doSend: vi.fn(), on: vi.fn(), off: vi.fn() }))
const users = vi.hoisted(() => ({ host: { attributes: { userId: 'host' } } }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn() }))
vi.mock('@nextcloud/router', () => ({ generateOcsUrl: (u) => u }))
vi.mock('../../../store/index.js', () => ({ default: { getters: {} } }))
vi.mock('../../../stores/actor.ts', () => ({ useActorStore: () => ({ actorType: 'users' }) }))
vi.mock('../../../stores/token.ts', () => ({ useTokenStore: () => ({ token: 'tok' }) }))
vi.mock('../../../utils/k4log.js', () => ({ k4log: vi.fn() }))
vi.mock('../../../utils/webrtc/index.js', () => ({
	beforeLeaveCall: {},
	callParticipantCollection: { callParticipantModels: [], get: (s) => users[s] ?? null },
	k4drawSignaling: () => sig,
}))

import { endShow, startShow } from './useDrawing.js'

const send = (d) => sig.on.mock.calls.find((c) => c[0] === 'message')[1]({ type: 'k4draw', v: 1, ...d })
const replay = (pts) => ({
	from: 'host',
	op: 'r',
	k: 'host:s1',
	last: 1,
	marks: [{ id: 'stroke', author: 'host', tool: 'marker', pts, u: 1 }],
})
const livePoints = () => window.__k4draw.shows.get('host:s1').marks.get('host/stroke').pts.flat()

describe('k4draw replay for a stroke already in progress (NAS_CLOUD#110 В3)', () => {
	beforeEach(async () => {
		await endShow()
		startShow()
		send({ from: 'host', op: 'h', k: 'host:s1' })
	})

	it('adds the snapshot tail when live start, points and end arrived first', () => {
		send({ from: 'host', op: 's', k: 'host:s1', id: 'stroke', tool: 'marker' })
		send({ from: 'host', op: 'p', k: 'host:s1', id: 'stroke', pts: [0.1, 0.1, 0.2, 0.2] })
		send({ from: 'host', op: 'e', k: 'host:s1', id: 'stroke' })

		send(replay([0.1, 0.1, 0.2, 0.2, 0.3, 0.3]))

		expect(livePoints()).toEqual([0.1, 0.1, 0.2, 0.2, 0.3, 0.3])
		expect(window.__k4draw.shows.get('host:s1').marks.get('host/stroke').done).toBe(true)
	})

	it('continues from the snapshot when live points arrive afterward', () => {
		send(replay([0.1, 0.1, 0.2, 0.2]))

		send({ from: 'host', op: 'p', k: 'host:s1', id: 'stroke', pts: [0.3, 0.3] })
		send(replay([0.1, 0.1, 0.2, 0.2])) // задержавшийся старый снимок не должен откатить новый live-хвост
		send({ from: 'host', op: 'e', k: 'host:s1', id: 'stroke' })

		expect(livePoints()).toEqual([0.1, 0.1, 0.2, 0.2, 0.3, 0.3])
		expect(window.__k4draw.shows.get('host:s1').marks.get('host/stroke').done).toBe(true)
	})
})
