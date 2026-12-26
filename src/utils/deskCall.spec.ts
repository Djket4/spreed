/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { afterEach, describe, expect, it } from 'vitest'
import { consumeDeskCall } from './deskCall.ts'

describe('Desk call handoff', () => {
	const key = 'k7:desk-call'
	afterEach(() => sessionStorage.removeItem(key))

	it('does not enter on a shared URL or a reload', () => {
		expect(consumeDeskCall('room', 'owner')).toBe(false)
		sessionStorage.setItem(key, JSON.stringify({ token: 'room', uid: 'owner', at: Date.now() }))
		expect(consumeDeskCall('room', 'owner')).toBe(true)
		expect(consumeDeskCall('room', 'owner')).toBe(false)
	})

	it.each([
		['other', 'owner', 0],
		['room', 'guest', 0],
		['room', null, 0],
		['room', 'owner', 61000],
		['room', 'owner', -61000],
	] as const)('rejects mismatched or stale requests (%s, %s, %s)', (token, user, age) => {
		sessionStorage.setItem(key, JSON.stringify({ token: 'room', uid: 'owner', at: Date.now() - age }))
		expect(consumeDeskCall(token, user)).toBe(false)
		expect(sessionStorage.getItem(key)).toBeNull()
	})

	it('ignores malformed handoffs', () => {
		sessionStorage.setItem(key, '{')
		expect(consumeDeskCall('room', 'owner')).toBe(false)
	})
})
