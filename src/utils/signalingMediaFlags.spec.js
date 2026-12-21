/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import axios from '@nextcloud/axios'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Signaling from './signaling.js'

function deferred() {
	let resolve, reject
	const promise = new Promise((ok, fail) => {
		resolve = ok
		reject = fail
	})
	return { promise, resolve, reject }
}

describe('call flag PUT session boundaries (NAS_CLOUD#808)', () => {
	afterEach(() => vi.restoreAllMocks())

	it('bounds a lost response and propagates the timeout', async () => {
		const failure = new Error('timeout')
		const put = vi.spyOn(axios, 'put').mockRejectedValue(failure)
		const signal = new Signaling.Base({})
		signal.currentCallToken = 'room'
		await expect(signal.updateCurrentCallFlags(3)).rejects.toThrow()
		expect(put).toHaveBeenCalledWith(expect.any(String), { flags: 3 }, { timeout: 5000 })
		expect(signal.currentCallFlags).toBeNull()
	})

	it('does not apply an old success after leaving and rejoining the same room and session', async () => {
		const request = deferred()
		vi.spyOn(axios, 'put').mockReturnValue(request.promise)
		const signal = new Signaling.Base({})
		signal.currentCallToken = 'room'
		signal.nextcloudSessionId = 'same-session'
		signal.currentCallFlags = 3
		const trigger = vi.spyOn(signal, '_trigger')
		const update = signal.updateCurrentCallFlags(1)
		signal._resetCurrentCallParameters()
		signal.currentCallToken = 'room'
		signal.currentCallFlags = 3
		request.resolve()
		await update
		expect(signal.currentCallFlags).toBe(3)
		expect(trigger).not.toHaveBeenCalled()
	})
})
