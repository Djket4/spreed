/*
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('../../browserCheck.ts', () => ({ isIOS: true, isSafari: false, isChromium: false }))
import { mediaDevicesManager } from '../../webrtc/index.js'
import MediaDevicesSource from './MediaDevicesSource.js'

function track(props = {}) {
	return { kind: 'audio', enabled: true, muted: true, readyState: 'live', stop: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), ...props }
}
function stream(item) {
	return { getAudioTracks: () => [item], getTracks: () => [item] }
}

describe('iOS microphone recovery on unmute', () => {
	let source, old, capture, device
	beforeEach(() => {
		device = 'mic'
		vi.spyOn(mediaDevicesManager, 'get').mockImplementation(() => device)
		capture = vi.spyOn(mediaDevicesManager, 'getUserMedia')
		source = new MediaDevicesSource()
		source._active = true
		old = track()
		source._setOutputTrack('audio', old)
	})
	afterEach(() => {
		source.stop()
		vi.restoreAllMocks()
	})

	test('replaces an interrupted capture and preserves the old one until success', async () => {
		const next = track({ muted: false })
		capture.mockResolvedValue(stream(next))
		source.recoverAudioAfterUnmute(() => true)
		expect(old.stop).not.toHaveBeenCalled()
		await vi.waitFor(() => expect(source.getOutputTrack('audio')).toBe(next))
		expect(old.stop).toHaveBeenCalledOnce()
	})

	test.each(['ended', 'missing'])('reacquires a %s track', async (condition) => {
		if (condition === 'ended') {
			old.readyState = 'ended'
			old.muted = false
		} else {
			source._setOutputTrack('audio', null)
		}
		const next = track({ muted: false })
		capture.mockResolvedValue(stream(next))
		source.recoverAudioAfterUnmute(() => true)
		await vi.waitFor(() => expect(source.getOutputTrack('audio')).toBe(next))
	})

	test.each(['healthy', 'disallowed', 'no device', 'inactive'])('does not capture when %s', (condition) => {
		if (condition === 'healthy') {
			old.muted = false
		}
		if (condition === 'disallowed') {
			source._audioAllowed = false
		}
		if (condition === 'no device') {
			device = null
		}
		if (condition === 'inactive') {
			source._active = false
		}
		source.recoverAudioAfterUnmute(() => true)
		expect(capture).not.toHaveBeenCalled()
	})

	test.each(['muted again', 'device changed', 'recovered', 'stopped'])('discards pending capture when %s', async (condition) => {
		let resolve
		capture.mockReturnValue(new Promise((done) => {
			resolve = done
		}))
		let enabled = true
		source.recoverAudioAfterUnmute(() => enabled)
		if (condition === 'muted again') {
			enabled = false
		}
		if (condition === 'device changed') {
			device = 'other'
		}
		if (condition === 'recovered') {
			old.muted = false
		}
		if (condition === 'stopped') {
			source.stop()
		}
		const next = track()
		resolve(stream(next))
		await vi.waitFor(() => expect(next.stop).toHaveBeenCalledOnce())
	})

	test('keeps the previous track on capture failure', async () => {
		capture.mockRejectedValue(new Error('denied'))
		source.recoverAudioAfterUnmute(() => true)
		await vi.waitFor(() => expect(source._unmuteAudioRecovery).toBe(false))
		expect(source.getOutputTrack('audio')).toBe(old)
		expect(old.stop).not.toHaveBeenCalled()
	})
})

test('a pending RTP recovery does not install a track after a new mute', async () => {
	const source = new MediaDevicesSource()
	source._active = true
	const original = track({ muted: false })
	const replacement = track({ muted: false })
	source._setOutputTrack('audio', original)
	vi.spyOn(mediaDevicesManager, 'get').mockReturnValue('mic')
	let resolve
	vi.spyOn(mediaDevicesManager, 'getUserMedia').mockReturnValue(new Promise((done) => {
		resolve = done
	}))
	let enabled = true
	const pending = source.recoverAudioAfterRtpStall(() => enabled)
	enabled = false
	resolve(stream(replacement))
	await pending
	expect(replacement.stop).toHaveBeenCalledOnce()
	expect(source.getOutputTrack('audio')).toBe(original)
	source.stop()
	vi.restoreAllMocks()
})
