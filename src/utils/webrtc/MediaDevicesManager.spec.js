/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import BrowserStorage from '../../services/BrowserStorage.js'
import { calllog } from '../calllog.js'
import MediaDevicesManager from './MediaDevicesManager.js'

vi.mock('../calllog.js', () => ({ calllog: vi.fn() }))
vi.mock('../browserCheck.ts', async (importOriginal) => ({ ...await importOriginal(), isIOS: true }))

describe('MediaDevicesManager getUserMedia', () => {
	afterEach(() => {
		vi.clearAllMocks()
		vi.unstubAllGlobals()
	})

	test.each([true, false])('rejects one denied capture while device enumeration was pending (success: %s)', async (enumerationSucceeds) => {
		const denial = new DOMException('Access denied', 'NotAllowedError')
		const manager = new MediaDevicesManager()
		const getUserMedia = vi.fn().mockRejectedValue(denial)
		const enumerateDevices = vi.fn().mockResolvedValue([])
		vi.stubGlobal('navigator', { mediaDevices: { getUserMedia, enumerateDevices } })
		manager._pendingEnumerateDevicesPromise = enumerationSucceeds ? Promise.resolve() : Promise.reject(new Error('Enumeration failed'))

		await expect(manager.getUserMedia({ audio: true }, 'preview')).rejects.toBe(denial)
		expect(getUserMedia).toHaveBeenCalledTimes(1)
		expect(calllog).toHaveBeenCalledExactlyOnceWith('gum_err', { name: 'NotAllowedError', a: true, v: false, src: 'preview' })
	})
})

describe('explicit AirPods output pairing', () => {
	const phone = { kind: 'audioinput', deviceId: 'phone', groupId: 'phone-group', label: 'iPhone Microphone' }
	const input = { kind: 'audioinput', deviceId: 'air-mic', groupId: 'air-group', label: 'AirPods' }
	const output = { kind: 'audiooutput', deviceId: 'air-out', groupId: 'air-group', label: 'AirPods' }
	let manager
	let track
	let devices

	beforeEach(async () => {
		for (const key of ['audioInputId', 'audioInputPreferences', 'audioOutputId', 'audioOutputPreferences']) {
			BrowserStorage.removeItem(key)
		}
		devices = [phone, input, output]
		vi.stubGlobal('navigator', { mediaDevices: { enumerateDevices: vi.fn(async () => devices) } })
		manager = new MediaDevicesManager()
		manager.isAudioOutputSelectSupported = true
		await manager._updateDevices()
		track = { kind: 'audio', readyState: 'live', enabled: true, addEventListener: vi.fn(), getSettings: () => ({ deviceId: 'phone' }) }
		const stream = { getTracks: () => [track], getAudioTracks: () => [track], getVideoTracks: () => [] }
		manager._registerStream(stream)
		manager._updateSelectedDevicesFromGetUserMediaResult(stream)
		// Closing device settings also promotes the selected input even without a manual change.
		manager.updatePreferences('audioinput')
	})

	afterEach(() => {
		for (const key of ['audioInputId', 'audioInputPreferences', 'audioOutputId', 'audioOutputPreferences']) {
			BrowserStorage.removeItem(key)
		}
		vi.unstubAllGlobals()
	})

	test('uses the uniquely paired microphone after explicit output choice with normal saved preferences', async () => {
		expect(manager.get('audioInputId')).toBe('phone')
		expect(BrowserStorage.getItem('audioInputId')).toBeNull()
		expect(JSON.parse(BrowserStorage.getItem('audioInputPreferences')).length).toBeGreaterThan(0)
		await manager._updateDevices()
		expect(manager.get('audioInputId')).toBe('phone')
		const listener = vi.fn()
		manager.on('change:audioInputId', listener)
		manager.set('audioOutputId', output.deviceId)
		expect(manager.get('audioInputId')).toBe('air-mic')
		expect(listener).toHaveBeenCalledOnce()
	})

	test.each(['manual input', 'muted', 'no sink support', 'no active track', 'no group', 'ambiguous', 'carplay', 'speaker'])('does not switch for %s', (condition) => {
		if (condition === 'manual input') {
			manager.set('audioInputId', 'phone')
		}
		if (condition === 'muted') {
			track.enabled = false
		}
		if (condition === 'no sink support') {
			manager.isAudioOutputSelectSupported = false
		}
		if (condition === 'no active track') {
			manager._tracks = []
		}
		if (condition === 'no group') {
			manager.attributes.devices.find((device) => device.deviceId === output.deviceId).groupId = ''
		}
		if (condition === 'ambiguous') {
			manager.attributes.devices.push({ ...input, deviceId: 'another-input' })
		}
		if (condition === 'carplay' || condition === 'speaker') {
			manager.attributes.devices.find((device) => device.deviceId === output.deviceId).label = condition === 'carplay' ? 'AirPods CarPlay' : 'iPhone speaker'
		}
		manager.set('audioOutputId', output.deviceId)
		expect(manager.get('audioInputId')).toBe('phone')
	})
})

describe('MediaDevicesManager audio output', () => {
	const speaker = { kind: 'audiooutput', deviceId: 'speaker', label: 'Speaker' }
	const headset = { kind: 'audiooutput', deviceId: 'headset', label: 'Headset' }

	afterEach(() => {
		for (const key of ['audioOutputId', 'audioOutputPreferences', 'audioOutputDevicePreferred']) {
			BrowserStorage.removeItem(key)
		}
		vi.unstubAllGlobals()
	})

	test.each([null, 'default', 'local-storage-null-device-id'])('follows the system with no saved explicit output (%s)', async (savedId) => {
		BrowserStorage.setItem('audioOutputPreferences', JSON.stringify([speaker, headset]))
		// A marker can remain from selecting the old browser default entry.
		BrowserStorage.setItem('audioOutputDevicePreferred', true)
		if (savedId !== null) {
			BrowserStorage.setItem('audioOutputId', savedId)
		}
		const manager = new MediaDevicesManager()
		const enumerateDevices = vi.fn().mockResolvedValueOnce([speaker]).mockResolvedValueOnce([headset, speaker])
		vi.stubGlobal('navigator', { mediaDevices: { enumerateDevices } })

		await manager._updateDevices()
		expect(manager.get('audioOutputId')).toBe('')
		await manager._updateDevices()
		expect(manager.get('audioOutputId')).toBe('')
	})

	test('restores a saved explicit output and returns to system routing when it disappears', async () => {
		BrowserStorage.setItem('audioOutputId', speaker.deviceId)
		const manager = new MediaDevicesManager()
		const enumerateDevices = vi.fn()
			.mockResolvedValueOnce([{ kind: 'audiooutput', deviceId: '', label: '' }])
			.mockResolvedValueOnce([speaker])
			.mockResolvedValueOnce([headset, speaker])
			.mockResolvedValueOnce([headset])
			.mockResolvedValueOnce([speaker, headset])
		vi.stubGlobal('navigator', { mediaDevices: { enumerateDevices } })

		await manager._updateDevices()
		expect(manager.get('audioOutputId')).toBe('')
		await manager._updateDevices()
		expect(manager.get('audioOutputId')).toBe(speaker.deviceId)
		await manager._updateDevices()
		expect(manager.get('audioOutputId')).toBe(speaker.deviceId)
		await manager._updateDevices()
		expect(manager.get('audioOutputId')).toBe('')
		expect(BrowserStorage.getItem('audioOutputId')).toBeNull()
		await manager._updateDevices()
		expect(manager.get('audioOutputId')).toBe('')

		manager.set('audioOutputId', speaker.deviceId)
		expect(manager.get('audioOutputId')).toBe(speaker.deviceId)
		manager.set('audioOutputId', '')
		expect(manager.get('audioOutputId')).toBe('')
		expect(BrowserStorage.getItem('audioOutputId')).toBeNull()
	})
})
