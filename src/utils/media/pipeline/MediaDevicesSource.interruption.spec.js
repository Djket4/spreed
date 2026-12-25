/**
 * SPDX-FileCopyrightText: 2026 Ket4tec
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { mediaDevicesManager } from '../../webrtc/index.js'
import MediaDevicesSource from './MediaDevicesSource.js'

vi.mock('../../browserCheck.ts', async (importOriginal) => ({ ...await importOriginal(), isSafari: true }))

let source
let oldTrack
let capture

function track(id) {
	const result = new EventTarget()
	return Object.assign(result, { id, kind: 'audio', enabled: true, muted: false, stop: vi.fn(), getSettings: () => ({ deviceId: 'mic' }) })
}

beforeEach(() => {
	vi.useFakeTimers()
	vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
	vi.stubGlobal('navigator', { permissions: { query: vi.fn().mockResolvedValue({ state: 'granted' }) } })
	vi.spyOn(mediaDevicesManager, 'get').mockReturnValue('mic')
	const next = track('next')
	capture = vi.spyOn(mediaDevicesManager, 'getUserMedia').mockResolvedValue({ getTracks: () => [next] })
	source = new MediaDevicesSource()
	source._active = true
	oldTrack = track('old')
	source._setOutputTrack('audio', oldTrack)
})

afterEach(() => {
	source.stop()
	vi.useRealTimers()
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
})

test('mute события дорожки без смены вкладки восстанавливает включённый микрофон', async () => {
	oldTrack.muted = true
	oldTrack.dispatchEvent(new Event('mute'))
	await vi.advanceTimersByTimeAsync(3000)
	expect(capture).toHaveBeenCalledTimes(1)
	expect(source.getOutputTrack('audio').id).toBe('next')
})

test.each(['disabled', 'disallowed', 'recovered', 'stopped'])('отмена восстановления: %s', async (reason) => {
	oldTrack.muted = true
	oldTrack.dispatchEvent(new Event('mute'))
	if (reason === 'disabled') {
		oldTrack.enabled = false
	}
	if (reason === 'disallowed') {
		source.setAudioAllowed(false)
	}
	if (reason === 'recovered') {
		oldTrack.muted = false
	}
	if (reason === 'stopped') {
		source.stop()
	}
	await vi.advanceTimersByTimeAsync(3000)
	expect(capture).not.toHaveBeenCalled()
})
