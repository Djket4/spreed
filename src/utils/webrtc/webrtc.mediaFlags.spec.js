/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ instance: null, k4log: vi.fn() }))
vi.mock('../k4log.js', () => ({ k4log: mocks.k4log }))
vi.mock('./simplewebrtc/simplewebrtc.js', () => ({
	default: function() { return mocks.instance },
}))
vi.mock('./LocalStateBroadcasterMcu.ts', () => ({ LocalStateBroadcasterMcu: class { destroy() {} } }))
vi.mock('./LocalStateBroadcasterNoMcu.ts', () => ({ LocalStateBroadcasterNoMcu: class { destroy() {} } }))
vi.mock('../sounds.js', () => ({ Sounds: { playJoin: vi.fn(), playLeave: vi.fn() } }))

import { destroyWebRtc, initWebRtc } from './webrtc.js'

function deferred() {
	let resolve, reject
	const promise = new Promise((ok, fail) => {
		resolve = ok
		reject = fail
	})
	return { promise, resolve, reject }
}

describe('call media flag reconciliation (NAS_CLOUD#808)', () => {
	let handlers, mediaHandlers, signal, tracks, pending, media
	const tick = async (ms = 0) => vi.advanceTimersByTimeAsync(ms)
	beforeEach(() => {
		vi.useFakeTimers()
		mocks.k4log.mockClear()
		handlers = {}
		mediaHandlers = {}
		tracks = { audio: true, video: false, track: new EventTarget() }
		tracks.track.readyState = 'live'
		tracks.track.enabled = false
		pending = []
		media = {
			localStreams: [{ getTracks: () => [tracks.track], getAudioTracks: () => tracks.audio ? [tracks.track] : [], getVideoTracks: () => tracks.video ? [tracks.track] : [] }],
			on: vi.fn(),
			getPeers: vi.fn(() => []),
		}
		mocks.instance = { webrtc: media, on: (e, f) => (mediaHandlers[e] ??= []).push(f), off: vi.fn(), leaveCall: vi.fn(), disconnect: vi.fn(), getLocalScreen: () => null }
		signal = {
			currentCallToken: 'room',
			flags: 3,
			on: (e, f) => (handlers[e] ??= []).push(f),
			off: vi.fn(),
			emit: vi.fn(),
			getCurrentCallFlags() { return this.flags },
			getSessionId: () => 'me',
			hasFeature: (f) => f === 'mcu',
			updateCurrentCallFlags: vi.fn((flags) => {
				const d = deferred()
				pending.push({ flags, ...d })
				return d.promise.then(() => {
					signal.flags = flags
				})
			}),
			requestOffer: vi.fn(),
		}
		initWebRtc(signal, { callParticipantModels: [] }, {})
	})
	afterEach(() => {
		destroyWebRtc()
		vi.clearAllTimers()
		vi.useRealTimers()
		vi.restoreAllMocks()
	})
	const join = () => handlers.joinCall.at(-1)('room')
	const leave = () => handlers.leaveCall.at(-1)('room', false)
	const replace = (track) => mediaHandlers.localTrackReplaced[0](track)

	it.each([16, 32])('defers Desk devices until explicitly requested, starting with permission %i', (device) => {
		const rtc = mocks.instance
		rtc.roomName = 'room'
		rtc.joinCall = vi.fn()
		rtc.startLocalVideo = vi.fn()
		Object.assign(media, {
			isAudioAllowed: () => false,
			isVideoAllowed: () => false,
			isLocalMediaActive: () => false,
			allowAudio: vi.fn(),
			allowVideo: vi.fn(),
			disallowAudio: vi.fn(),
			disallowVideo: vi.fn(),
			mute: vi.fn(),
			pauseVideo: vi.fn(),
		})
		rtc.startMedia('room', 1, true)
		expect(rtc.joinCall).toHaveBeenCalledWith('room', { audio: false, video: false })
		handlers.usersInRoom.at(-1)([{ sessionId: 'me', inCall: 1, participantPermissions: 48 }])
		expect(rtc.requestDeskDevice('other', device, 48)).toBe(false)
		expect(rtc.requestDeskDevice('room', device, 0)).toBe(false)
		expect(rtc.startLocalVideo).not.toHaveBeenCalled()
		expect(rtc.requestDeskDevice('room', device, 48)).toBe(true)
		expect(rtc.startLocalVideo).toHaveBeenCalledWith({ audio: device === 16, video: device === 32 })
		expect(rtc.requestDeskDevice('room', device, 48)).toBe(false)
		expect(rtc.isDeskDeviceDeferred(48 ^ device)).toBe(true)
		rtc.startMedia('other', 7)
		expect(rtc.isDeskDeviceDeferred(48)).toBe(false)
		expect(rtc.joinCall).toHaveBeenLastCalledWith('other', { audio: true, video: true })
	})

	it('joins as a listener without a capture stream', () => {
		signal.flags = 1
		media.localStreams = [null]
		join()
		expect(signal.updateCurrentCallFlags).not.toHaveBeenCalled()
	})

	it('serializes a delayed acknowledgement and corrects it for the restored track', async () => {
		join()
		tracks.audio = false
		replace(null)
		expect(pending.map((p) => p.flags)).toEqual([1])
		tracks.audio = true
		replace({})
		expect(pending).toHaveLength(1)
		pending[0].resolve()
		await tick()
		expect(pending.map((p) => p.flags)).toEqual([1, 3])
		pending[1].resolve()
		await tick()
		expect(signal.flags).toBe(3)
		expect(mocks.k4log).toHaveBeenCalledWith('audio.flags.updated', { flags: 1 })
		expect(mocks.k4log).toHaveBeenCalledWith('audio.flags.updated', { flags: 3 })
	})

	it('retries a lost response even when the last confirmed flag matches the restored track', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {})
		join()
		tracks.audio = false
		replace(null)
		tracks.audio = true
		pending[0].reject(new Error('timeout'))
		await tick(5000)
		expect(mocks.k4log).toHaveBeenCalledWith('audio.flags.failed', { flags: 1 })
		expect(pending.map((p) => p.flags)).toEqual([1, 3])
		pending[1].resolve()
		await tick()
		expect(signal.flags).toBe(3)
	})

	it('finds an ended track even without a replacement event and preserves muted live tracks', async () => {
		join()
		await tick(5000)
		expect(pending).toHaveLength(0)
		tracks.audio = false
		tracks.track.readyState = 'ended'
		tracks.track.dispatchEvent(new Event('ended'))
		expect(pending[0].flags).toBe(1)
	})

	it('stops retries on leave and ignores completion of an old generation after rejoin', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {})
		join()
		tracks.audio = false
		replace(null)
		leave()
		signal.flags = 3
		tracks.audio = true
		join()
		pending[0].reject(new Error('late response'))
		await tick(10000)
		expect(pending).toHaveLength(1)
		expect(mocks.k4log).not.toHaveBeenCalledWith('audio.flags.failed', expect.anything())
	})

	it('limits retries on persistent failures and resumes when the track changes', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {})
		join()
		tracks.audio = false
		replace(null)
		for (let i = 0; i < 3; i++) {
			pending[i].reject(new Error('offline'))
			await tick(5000)
		}
		expect(pending).toHaveLength(3)
		await tick(30000)
		expect(pending).toHaveLength(3)
		tracks.audio = true
		replace({})
		expect(pending).toHaveLength(4)
	})

	it('stops delayed retry and removes ended listeners on destroy', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {})
		join()
		tracks.audio = false
		replace(null)
		pending[0].reject(new Error('offline'))
		await tick()
		destroyWebRtc()
		tracks.track.readyState = 'ended'
		tracks.track.dispatchEvent(new Event('ended'))
		await tick(10000)
		expect(pending).toHaveLength(1)
	})

	it('requests the missing MCU subscription once when an existing participant acquires media', () => {
		const models = new Map()
		const model = { get: () => false, set: vi.fn(), setActor: vi.fn(), setUserId: vi.fn(), setNextcloudSessionId: vi.fn(), setPeer: vi.fn() }
		const collection = { callParticipantModels: [], get: (id) => models.get(id), add: ({ peerId }) => {
			models.set(peerId, model)
			return model
		}, remove: vi.fn() }
		// Use a fresh instance with no local publisher, as in a listen-only client.
		destroyWebRtc()
		media.localStreams = []
		initWebRtc(signal, collection, { setPeerNeeded: vi.fn() })
		handlers.beforeJoinCall.at(-1)('room')
		const users = (flags) => [{ sessionId: 'me', inCall: 1 }, { sessionId: 'remote', inCall: flags }]
		handlers.usersInRoom.at(-2)(users(1))
		expect(models.size).toBe(1)
		expect(signal.requestOffer).not.toHaveBeenCalled()
		handlers.usersInRoom.at(-2)(users(3))
		expect(signal.requestOffer).toHaveBeenCalledTimes(1)
		expect(mocks.k4log).toHaveBeenCalledWith('media.subscription.requested', { id: 'remote' })
		handlers.usersInRoom.at(-2)(users(3))
		expect(signal.requestOffer).toHaveBeenCalledTimes(1)
		media.getPeers.mockReturnValue([{}])
		// No extra request is sent when a peer already exists.
		handlers.usersInRoom.at(-2)(users(3))
		expect(signal.requestOffer).toHaveBeenCalledTimes(1)
	})

	it('logs an incoming audio track once and ignores events after leaving', () => {
		handlers.beforeJoinCall.at(-1)('room')
		const peer = { id: 'remote', type: 'video', stream: { getAudioTracks: () => [{}], getVideoTracks: () => [] } }
		mediaHandlers.peerStreamAdded[0](peer)
		mediaHandlers.peerStreamAdded[0](peer)
		expect(mocks.k4log.mock.calls.filter(([event]) => event === 'audio.track.received')).toEqual([['audio.track.received', { id: 'remote' }]])
		handlers.beforeLeaveCall.forEach((handler) => handler('room', false))
		mediaHandlers.peerStreamAdded[0]({ ...peer })
		expect(mocks.k4log.mock.calls.filter(([event]) => event === 'audio.track.received')).toHaveLength(1)
	})

	it('does not log a late successful update after leaving starts', async () => {
		join()
		tracks.audio = false
		replace(null)
		handlers.beforeLeaveCall.forEach((handler) => handler('room', false))
		pending[0].resolve()
		await tick()
		expect(mocks.k4log).not.toHaveBeenCalledWith('audio.flags.updated', expect.anything())
	})
})
