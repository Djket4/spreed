/*
 * SPDX-FileCopyrightText: 2022 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { mediaDevicesManager } from '../../webrtc/index.js'
import { LocalMediaModel } from '../../webrtc/models/LocalMediaModel.js'
import MediaDevicesSource, { START_VIDEO_CONSTRAINTS } from './MediaDevicesSource.js'
import TrackEnabler from './TrackEnabler.js'
import TrackToStream from './TrackToStream.js'

/**
 * Helper function to create MediaStreamTrack mocks with just the attributes and
 * methods used by MediaDevicesSource.
 *
 * @param {string} id the ID of the track
 * @param {kind} kind the kind ("audio" or "video") of the track
 * @param {deviceId} deviceId the ID of the device that this track belongs to
 */
function newMediaStreamTrackMock(id, kind, deviceId = undefined) {
	/**
	 * MediaStreamTrackMock constructor.
	 */
	function MediaStreamTrackMock() {
		this._endedEventHandlers = []
		this.id = id
		this.kind = kind
		this.addEventListener = vi.fn((eventName, eventHandler) => {
			if (eventName !== 'ended') {
				return
			}

			this._endedEventHandlers.push(eventHandler)
		})
		this.removeEventListener = vi.fn((eventName, eventHandler) => {
			if (eventName !== 'ended') {
				return
			}

			const index = this._endedEventHandlers.indexOf(eventHandler)
			if (index !== -1) {
				this._endedEventHandlers.splice(index, 1)
			}
		})
		this.stop = vi.fn()
		this.getSettings = vi.fn(() => {
			return {
				deviceId: deviceId || kind + '-device',
			}
		})
	}
	return new MediaStreamTrackMock()
}

/**
 * Helper function to create MediaStreamTrack mocks with just the attributes and
 * methods used by MediaDevicesSource.
 *
 * @param {string} id the ID of the track
 */
function newMediaStreamMock(id) {
	/**
	 * MediaStreamMock constructor.
	 */
	function MediaStreamMock() {
		this._tracks = []
		this.id = id
		this.getTracks = vi.fn(() => {
			return this._tracks
		})
		this.getAudioTracks = vi.fn(() => {
			return this._tracks.filter((track) => track.kind === 'audio')
		})
		this.getVideoTracks = vi.fn(() => {
			return this._tracks.filter((track) => track.kind === 'video')
		})
	}
	return new MediaStreamMock()
}

describe('foreground microphone recovery', () => {
	let source
	let track
	let query

	beforeEach(() => {
		vi.useFakeTimers()
		vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
		query = vi.fn().mockResolvedValue({ state: 'granted' })
		vi.stubGlobal('navigator', { permissions: { query } })
		vi.spyOn(mediaDevicesManager, 'get').mockReturnValue('audio-device')
		source = new MediaDevicesSource()
		source._active = true
		track = Object.assign(newMediaStreamTrackMock('old', 'audio'), { enabled: true, muted: true })
		source._setOutputTrack('audio', track)
	})

	afterEach(() => {
		source.stop()
		vi.useRealTimers()
		vi.unstubAllGlobals()
		vi.restoreAllMocks()
	})

	test('reacquires once after the grace period when still muted', async () => {
		const replacement = Object.assign(newMediaStreamTrackMock('new', 'audio'), { enabled: true, muted: false })
		const stream = newMediaStreamMock('replacement')
		stream._tracks.push(replacement)
		const capture = vi.spyOn(mediaDevicesManager, 'getUserMedia').mockResolvedValue(stream)
		source._handleVisibilityChanged()
		source._handleVisibilityChanged()
		await vi.advanceTimersByTimeAsync(3000)
		expect(capture).toHaveBeenCalledTimes(1)
		expect(source.getOutputTrack('audio')).toBe(replacement)
	})

	test.each([['foreground', true], ['device change', true], ['device change', false]])(
		'replacement through the pipeline preserves %s microphone enabled=%s',
		async (mode, enabled) => {
			vi.stubGlobal('MediaStream', class {
				tracks = []
				addTrack(t) { this.tracks.push(t) }
				removeTrack(t) { this.tracks = this.tracks.filter((item) => item !== t) }
				getTracks() { return this.tracks }
				getAudioTracks() { return this.tracks.filter((t) => t.kind === 'audio') }
				getVideoTracks() { return [] }
			})
			const enabler = new TrackEnabler()
			const sink = new TrackToStream()
			sink.addInputTrackSlot('audio')
			enabler.setEnabled(enabled)
			source.connectTrackSink('audio', enabler)
			enabler.connectTrackSink('default', sink, 'audio')
			const model = new LocalMediaModel()
			model._webRtc = { mute: () => enabler.setEnabled(false), pauseVideo: vi.fn(), emit: vi.fn() }
			sink.on('trackReplaced', () => model._handleLocalStreamChanged(sink.getStream()))
			track.stop.mockImplementation(() => track._endedEventHandlers.slice().forEach((handler) => handler()))
			const replacement = Object.assign(newMediaStreamTrackMock('new', 'audio'), { enabled: true })
			const stream = newMediaStreamMock('replacement')
			stream._tracks.push(replacement)
			const capture = vi.spyOn(mediaDevicesManager, 'getUserMedia').mockResolvedValue(stream)
			if (mode === 'foreground') {
				source._handleVisibilityChanged()
				await vi.advanceTimersByTimeAsync(3000)
			} else {
				source._handleAudioInputIdChanged(mediaDevicesManager, 'other-device')
				await vi.advanceTimersByTimeAsync(0)
			}
			expect(capture).toHaveBeenCalledWith({ audio: true }, 'callchange', { preserveExistingTracks: true })
			expect(replacement.enabled).toBe(enabled)
			expect(model.get('audioEnabled')).toBe(enabled)
			expect(track.stop).toHaveBeenCalledOnce()
		},
	)

	test('recovers when mute arrives after the page becomes visible', async () => {
		const replacement = Object.assign(newMediaStreamTrackMock('new', 'audio'), { enabled: true, muted: false })
		const stream = newMediaStreamMock('replacement')
		stream._tracks.push(replacement)
		const capture = vi.spyOn(mediaDevicesManager, 'getUserMedia').mockResolvedValue(stream)
		track.muted = false
		source._handleVisibilityChanged()
		track.muted = true
		await vi.advanceTimersByTimeAsync(3000)
		expect(capture).toHaveBeenCalledOnce()
		expect(source.getOutputTrack('audio')).toBe(replacement)
	})

	test.each(['resumed', 'disabled', 'no permission', 'stopped'])('does not request capture when %s', async (condition) => {
		const capture = vi.spyOn(mediaDevicesManager, 'getUserMedia')
		source._handleVisibilityChanged()
		if (condition === 'resumed') {
			track.muted = false
		}
		if (condition === 'disabled') {
			track.enabled = false
		}
		if (condition === 'no permission') {
			query.mockResolvedValue({ state: 'prompt' })
		}
		if (condition === 'stopped') {
			source.stop()
		}
		await vi.advanceTimersByTimeAsync(3000)
		expect(capture).not.toHaveBeenCalled()
	})

	test('keeps the existing track when recovery fails', async () => {
		vi.spyOn(mediaDevicesManager, 'getUserMedia').mockRejectedValue(new Error('failed'))
		source._handleVisibilityChanged()
		await vi.advanceTimersByTimeAsync(3000)
		expect(source.getOutputTrack('audio')).toBe(track)
		expect(track.stop).not.toHaveBeenCalled()
	})

	test('discards the replacement if the original recovers while capture is pending', async () => {
		let resolveCapture
		vi.spyOn(mediaDevicesManager, 'getUserMedia').mockReturnValue(new Promise((resolve) => {
			resolveCapture = resolve
		}))
		source._handleVisibilityChanged()
		await vi.advanceTimersByTimeAsync(3000)
		track.muted = false
		const replacement = newMediaStreamTrackMock('new', 'audio')
		const stream = newMediaStreamMock('replacement')
		stream._tracks.push(replacement)
		resolveCapture(stream)
		await vi.advanceTimersByTimeAsync(0)
		expect(source.getOutputTrack('audio')).toBe(track)
		expect(replacement.stop).toHaveBeenCalledOnce()
	})

	test.each(['disabled', 'hidden', 'disallowed', 'device changed'])(
		'discards foreground capture when %s while pending',
		async (condition) => {
			let resolveCapture
			const capture = vi.spyOn(mediaDevicesManager, 'getUserMedia').mockReturnValueOnce(new Promise((resolve) => {
				resolveCapture = resolve
			})).mockRejectedValue(new Error('next capture failed'))
			source._handleVisibilityChanged()
			await vi.advanceTimersByTimeAsync(3000)
			if (condition === 'disabled') {
				track.enabled = false
			} else if (condition === 'hidden') {
				vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
			} else if (condition === 'disallowed') {
				source.setAudioAllowed(false)
			} else if (condition === 'device changed') {
				source._handleAudioInputIdChanged(mediaDevicesManager, 'new-device')
			}
			const replacement = newMediaStreamTrackMock('new', 'audio')
			const stream = newMediaStreamMock('replacement')
			stream._tracks.push(replacement)
			resolveCapture(stream)
			await vi.advanceTimersByTimeAsync(0)
			expect(replacement.stop).toHaveBeenCalledOnce()
			expect(source.getOutputTrack('audio')).not.toBe(replacement)
			expect(capture).toHaveBeenCalled()
		},
	)
})

test('real manager keeps an incompatible existing track when foreground recovery is denied', async () => {
	vi.useFakeTimers()
	vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
	const getUserMedia = vi.fn().mockRejectedValue(new DOMException('Denied', 'NotAllowedError'))
	vi.stubGlobal('navigator', {
		permissions: { query: vi.fn().mockResolvedValue({ state: 'granted' }) },
		mediaDevices: { getUserMedia, enumerateDevices: vi.fn().mockResolvedValue([]) },
	})
	const savedTracks = mediaDevicesManager._tracks
	const savedInput = mediaDevicesManager.attributes.audioInputId
	const savedPending = mediaDevicesManager._pendingEnumerateDevicesPromise
	const track = Object.assign(newMediaStreamTrackMock('existing', 'audio'), { enabled: true, muted: true, readyState: 'live' })
	// echoCancellation is absent, so the normal incompatibility check would stop this track.
	track.getSettings.mockReturnValue({ deviceId: 'audio-device' })
	mediaDevicesManager._tracks = [track]
	mediaDevicesManager.attributes.audioInputId = 'audio-device'
	mediaDevicesManager._pendingEnumerateDevicesPromise = null
	const source = new MediaDevicesSource()
	source._active = true
	source._setOutputTrack('audio', track)
	try {
		source._handleVisibilityChanged()
		await vi.advanceTimersByTimeAsync(3000)
		expect(getUserMedia).toHaveBeenCalledOnce()
		expect(track.stop).not.toHaveBeenCalled()
		expect(source.getOutputTrack('audio')).toBe(track)
	} finally {
		source.stop()
		mediaDevicesManager._tracks = savedTracks
		mediaDevicesManager.attributes.audioInputId = savedInput
		mediaDevicesManager._pendingEnumerateDevicesPromise = savedPending
		vi.useRealTimers()
		vi.unstubAllGlobals()
		vi.restoreAllMocks()
	}
})

describe('MediaDevicesSource', () => {
	let mediaDevicesSource
	let retryNoVideoCallback
	let getUserMediaAudioTrack
	let getUserMediaVideoTrack
	let expectedAudioTrack
	let expectedVideoTrack

	beforeAll(() => {
		vi.spyOn(mediaDevicesManager, 'on')
		vi.spyOn(mediaDevicesManager, 'off')

		mediaDevicesManager._storeDeviceId = vi.fn()
	})

	beforeEach(() => {
		mediaDevicesSource = new MediaDevicesSource()

		retryNoVideoCallback = vi.fn()

		// Clear event listeners
		mediaDevicesManager._handlers = []
		mediaDevicesManager.on.mockClear()
		mediaDevicesManager.off.mockClear()

		vi.spyOn(mediaDevicesManager, 'getUserMedia').mockImplementation(async (constraints) => {
			// MediaDevicesManager.getUserMedia() updates the received
			// constraints if audio or video is requested but no audio or video
			// device is selected.
			if (constraints.audio && !getUserMediaAudioTrack) {
				constraints.audio = false
			}
			if (constraints.video && !getUserMediaVideoTrack) {
				constraints.video = false
			}

			// MediaDevicesManager.getUserMedia() will throw if the given
			// constraints reject both audio and video, or if there are no
			// selected devices.
			if (!constraints.audio && !constraints.video) {
				throw new Error('Audio and/or video is required')
			}

			const stream = newMediaStreamMock(JSON.stringify(constraints))

			if (constraints.audio && getUserMediaAudioTrack) {
				stream._tracks.push(getUserMediaAudioTrack)
			}
			if (constraints.video && getUserMediaVideoTrack) {
				stream._tracks.push(getUserMediaVideoTrack)
			}

			return stream
		})

		getUserMediaAudioTrack = null
		getUserMediaVideoTrack = null
		expectedAudioTrack = null
		expectedVideoTrack = null
		console.debug = vi.fn()
	})

	afterEach(() => {
		vi.clearAllMocks()
		mediaDevicesManager.getUserMedia.mockRestore()
	})

	afterAll(() => {
		vi.restoreAllMocks()
	})

	test('stops capture that resolves after leave and keeps a later call’s tracks', async () => {
		const lateStream = newMediaStreamMock('old call')
		const oldAudio = newMediaStreamTrackMock('old audio', 'audio')
		const oldVideo = newMediaStreamTrackMock('old video', 'video')
		lateStream._tracks.push(oldAudio, oldVideo)
		const { promise, resolve } = Promise.withResolvers()
		mediaDevicesManager.getUserMedia.mockReturnValueOnce(promise)

		const endingCall = mediaDevicesSource.start(retryNoVideoCallback)
		mediaDevicesSource.stop()

		getUserMediaAudioTrack = newMediaStreamTrackMock('new audio', 'audio')
		getUserMediaVideoTrack = newMediaStreamTrackMock('new video', 'video')
		await expect(mediaDevicesSource.start(retryNoVideoCallback)).resolves.toBe(true)
		resolve(lateStream)
		await expect(endingCall).resolves.toBe(false)

		expect(oldAudio.stop).toHaveBeenCalledOnce()
		expect(oldVideo.stop).toHaveBeenCalledOnce()
		expect(mediaDevicesSource.getOutputTrack('audio')).toBe(getUserMediaAudioTrack)
		expect(mediaDevicesSource.getOutputTrack('video')).toBe(getUserMediaVideoTrack)
		expect(mediaDevicesManager.on).toHaveBeenCalledTimes(2)

		mediaDevicesSource.stop()
		expect(getUserMediaAudioTrack.stop).toHaveBeenCalledOnce()
		expect(getUserMediaVideoTrack.stop).toHaveBeenCalledOnce()
	})

	test('does not retry a failed capture after the call has ended', async () => {
		const { promise, reject } = Promise.withResolvers()
		mediaDevicesManager.getUserMedia.mockReturnValueOnce(promise)

		const endingCall = mediaDevicesSource.start(retryNoVideoCallback)
		mediaDevicesSource.stop()
		reject(new Error('Permission prompt dismissed'))
		await expect(endingCall).resolves.toBe(false)

		expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledOnce()
		expect(mediaDevicesManager.on).not.toHaveBeenCalled()
	})

	describe('get allowed state', () => {
		test('audio and video are allowed by default', () => {
			expect(mediaDevicesSource.isAudioAllowed()).toBe(true)
			expect(mediaDevicesSource.isVideoAllowed()).toBe(true)
		})

		test('after modifying the audio state', () => {
			mediaDevicesSource.setAudioAllowed(false)

			expect(mediaDevicesSource.isAudioAllowed()).toBe(false)
			expect(mediaDevicesSource.isVideoAllowed()).toBe(true)
		})

		test('after modifying the video state', () => {
			mediaDevicesSource.setVideoAllowed(false)

			expect(mediaDevicesSource.isAudioAllowed()).toBe(true)
			expect(mediaDevicesSource.isVideoAllowed()).toBe(false)
		})
	})

	describe('start', () => {
		/**
		 * Checks the expected output tracks and event listeners.
		 */
		function assertStateAfterStart() {
			expect(mediaDevicesSource.getOutputTrack('audio')).toBe(expectedAudioTrack)
			expect(mediaDevicesSource.getOutputTrack('video')).toBe(expectedVideoTrack)

			expect(mediaDevicesManager.on).toHaveBeenCalledTimes(2)
			expect(mediaDevicesManager.on).toHaveBeenNthCalledWith(1, 'change:audioInputId', mediaDevicesSource._handleAudioInputIdChangedBound)
			expect(mediaDevicesManager.on).toHaveBeenNthCalledWith(2, 'change:videoInputId', mediaDevicesSource._handleVideoInputIdChangedBound)
		}

		describe('with audio and video', () => {
			test('when there are audio and video devices', () => {
				getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio')
				getUserMediaVideoTrack = newMediaStreamTrackMock('video', 'video')

				expectedAudioTrack = getUserMediaAudioTrack
				expectedVideoTrack = getUserMediaVideoTrack

				return mediaDevicesSource.start(retryNoVideoCallback).then(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})

			test('when there are audio and video devices but video could not be got', () => {
				getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio')
				getUserMediaVideoTrack = newMediaStreamTrackMock('video', 'video')

				mediaDevicesManager.getUserMedia.mockImplementationOnce(async (constraints) => {
					throw new Error('Video could not be got')
				})

				expectedAudioTrack = getUserMediaAudioTrack

				return mediaDevicesSource.start(retryNoVideoCallback).then(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(2)
					expect(retryNoVideoCallback).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).toHaveBeenCalledWith(new Error('Video could not be got'))
				})
			})

			test('when there are audio and video devices but none could be got', () => {
				getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio')
				getUserMediaVideoTrack = newMediaStreamTrackMock('video', 'video')

				mediaDevicesManager.getUserMedia.mockImplementationOnce(async (constraints) => {
					throw new Error('Audio and video could not be got')
				})
				mediaDevicesManager.getUserMedia.mockImplementationOnce(async (constraints) => {
					throw new Error('Audio could not be got')
				})
				mediaDevicesManager.getUserMedia.mockImplementationOnce(async (constraints) => {
					throw new Error('Video could not be got')
				})

				expect.hasAssertions()

				return mediaDevicesSource.start(retryNoVideoCallback).catch((error) => {
					assertStateAfterStart()

					expect(error).toEqual(new Error('Audio could not be got'))
					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(3)
					expect(retryNoVideoCallback).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).toHaveBeenCalledWith(new Error('Audio and video could not be got'))
				})
			})

			// ket4tec NAS_CLOUD#98
			test('when there are audio and video devices but the microphone could not be got', () => {
				getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio')
				getUserMediaVideoTrack = newMediaStreamTrackMock('video', 'video')

				mediaDevicesManager.getUserMedia.mockImplementationOnce(async (constraints) => {
					throw new Error('Permission denied by system')
				})
				mediaDevicesManager.getUserMedia.mockImplementationOnce(async (constraints) => {
					throw new Error('Permission denied by system')
				})

				expectedVideoTrack = getUserMediaVideoTrack

				return mediaDevicesSource.start(retryNoVideoCallback).then(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(3)
					expect(mediaDevicesManager.getUserMedia).toHaveBeenLastCalledWith(expect.objectContaining({ audio: false }), 'callstart')
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})

			test('when there are audio but no video devices', () => {
				getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio')

				expectedAudioTrack = getUserMediaAudioTrack

				return mediaDevicesSource.start(retryNoVideoCallback).then(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})

			test('when there are audio but no video devices and audio could not be got', () => {
				getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio')

				mediaDevicesManager.getUserMedia.mockImplementationOnce(async (constraints) => {
					constraints.video = false

					throw new Error('Audio could not be got')
				})

				expect.hasAssertions()

				return mediaDevicesSource.start(retryNoVideoCallback).catch(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})

			test('when there are video but no audio devices', () => {
				getUserMediaVideoTrack = newMediaStreamTrackMock('video', 'video')

				expectedVideoTrack = getUserMediaVideoTrack

				return mediaDevicesSource.start(retryNoVideoCallback).then(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})

			test('when there are video but no audio devices and video could not be got', () => {
				getUserMediaVideoTrack = newMediaStreamTrackMock('video', 'video')

				mediaDevicesManager.getUserMedia.mockImplementationOnce(async (constraints) => {
					constraints.audio = false

					throw new Error('Video could not be got')
				})

				expect.hasAssertions()

				return mediaDevicesSource.start(retryNoVideoCallback).catch(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})

			test('when there are no audio nor video devices', () => {
				expect.hasAssertions()

				return mediaDevicesSource.start(retryNoVideoCallback).catch(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})
		})

		describe('with audio', () => {
			beforeEach(() => {
				mediaDevicesSource.setVideoAllowed(false)
			})

			test('when there are audio and video devices', () => {
				getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio')
				getUserMediaVideoTrack = newMediaStreamTrackMock('video', 'video')

				expectedAudioTrack = getUserMediaAudioTrack

				return mediaDevicesSource.start(retryNoVideoCallback).then(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})

			test('when there are audio and video devices but audio could not be got', () => {
				getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio')
				getUserMediaVideoTrack = newMediaStreamTrackMock('video', 'video')

				mediaDevicesManager.getUserMedia.mockImplementationOnce(async (constraints) => {
					throw new Error('Audio could not be got')
				})

				expect.hasAssertions()

				return mediaDevicesSource.start(retryNoVideoCallback).catch(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})

			test('when there are audio but no video devices', () => {
				getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio')

				expectedAudioTrack = getUserMediaAudioTrack

				return mediaDevicesSource.start(retryNoVideoCallback).then(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})

			test('when there are audio but no video devices and audio could not be got', () => {
				getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio')

				mediaDevicesManager.getUserMedia.mockImplementationOnce(async (constraints) => {
					throw new Error('Audio could not be got')
				})

				expect.hasAssertions()

				return mediaDevicesSource.start(retryNoVideoCallback).catch(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})

			test('when there are video but no audio devices', () => {
				getUserMediaVideoTrack = newMediaStreamTrackMock('video', 'video')

				expect.hasAssertions()

				return mediaDevicesSource.start(retryNoVideoCallback).catch(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})

			test('when there are no audio nor video devices', () => {
				expect.hasAssertions()

				return mediaDevicesSource.start(retryNoVideoCallback).catch(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})
		})

		describe('with video', () => {
			beforeEach(() => {
				mediaDevicesSource.setAudioAllowed(false)
			})

			test('when there are audio and video devices', () => {
				getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio')
				getUserMediaVideoTrack = newMediaStreamTrackMock('video', 'video')

				expectedVideoTrack = getUserMediaVideoTrack

				return mediaDevicesSource.start(retryNoVideoCallback).then(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})

			test('when there are audio and video devices but video could not be got', () => {
				getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio')
				getUserMediaVideoTrack = newMediaStreamTrackMock('video', 'video')

				mediaDevicesManager.getUserMedia.mockImplementationOnce(async (constraints) => {
					throw new Error('Video could not be got')
				})

				expect.hasAssertions()

				return mediaDevicesSource.start(retryNoVideoCallback).catch(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})

			test('when there are audio but no video devices', () => {
				getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio')

				expect.hasAssertions()

				return mediaDevicesSource.start(retryNoVideoCallback).catch(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})

			test('when there are video but no audio devices', () => {
				getUserMediaVideoTrack = newMediaStreamTrackMock('video', 'video')

				expectedVideoTrack = getUserMediaVideoTrack

				return mediaDevicesSource.start(retryNoVideoCallback).then(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})

			test('when there are video but no audio devices and video could not be got', () => {
				getUserMediaVideoTrack = newMediaStreamTrackMock('video', 'video')

				mediaDevicesManager.getUserMedia.mockImplementationOnce(async (constraints) => {
					throw new Error('Video could not be got')
				})

				expect.hasAssertions()

				return mediaDevicesSource.start(retryNoVideoCallback).catch(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})

			test('when there are no audio nor video devices', () => {
				expect.hasAssertions()

				return mediaDevicesSource.start(retryNoVideoCallback).catch(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})
		})

		describe('with no audio nor video', () => {
			beforeEach(() => {
				mediaDevicesSource.setAudioAllowed(false)
				mediaDevicesSource.setVideoAllowed(false)
			})

			test('when there are audio and video devices', () => {
				getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio')
				getUserMediaVideoTrack = newMediaStreamTrackMock('video', 'video')

				expect.hasAssertions()

				return mediaDevicesSource.start(retryNoVideoCallback).catch(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})

			test('when there are audio but no video devices', () => {
				getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio')

				expect.hasAssertions()

				return mediaDevicesSource.start(retryNoVideoCallback).catch(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})

			test('when there are video but no audio devices', () => {
				getUserMediaVideoTrack = newMediaStreamTrackMock('video', 'video')

				expect.hasAssertions()

				return mediaDevicesSource.start(retryNoVideoCallback).catch(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})

			test('when there are no audio nor video devices', () => {
				expect.hasAssertions()

				return mediaDevicesSource.start(retryNoVideoCallback).catch(() => {
					assertStateAfterStart()

					expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
					expect(retryNoVideoCallback).not.toHaveBeenCalled()
				})
			})
		})
	})

	describe('change input id in MediaDevicesManager', () => {
		beforeEach(() => {
			getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio', 'audio-device')
			getUserMediaVideoTrack = newMediaStreamTrackMock('video', 'video', 'video-device')
		})

		test('to same device', async () => {
			await mediaDevicesSource.start(retryNoVideoCallback)

			mediaDevicesManager.set('audioInputId', 'audio-device')

			expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
			expect(mediaDevicesSource.getOutputTrack('audio')).toBe(getUserMediaAudioTrack)
			expect(getUserMediaAudioTrack.stop).not.toHaveBeenCalled()
		})

		test('from a device to no device', async () => {
			await mediaDevicesSource.start(retryNoVideoCallback)

			mediaDevicesManager.set('audioInputId', null)

			expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
			expect(mediaDevicesSource.getOutputTrack('audio')).toBe(null)
			expect(getUserMediaAudioTrack.stop).toHaveBeenCalledTimes(1)
		})

		test('from a device to another device', async () => {
			await mediaDevicesSource.start(retryNoVideoCallback)

			const originalGetUserMediaAudioTrack = getUserMediaAudioTrack

			getUserMediaAudioTrack = newMediaStreamTrackMock('audio-2', 'audio', 'audio-device-2')

			mediaDevicesManager.set('audioInputId', 'audio-device-2')

			// Wait until getUserMedia(), internally called by
			// MediaDevicesSource when the id is set, finishes.
			await new Promise(process.nextTick)

			expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(2)
			expect(mediaDevicesSource.getOutputTrack('audio')).toBe(getUserMediaAudioTrack)
			expect(getUserMediaAudioTrack.stop).not.toHaveBeenCalled()
			expect(originalGetUserMediaAudioTrack.stop).toHaveBeenCalledTimes(1)
		})

		test('from a device to another device but track could not be got', async () => {
			await mediaDevicesSource.start(retryNoVideoCallback)

			mediaDevicesManager.getUserMedia.mockImplementationOnce(async (constraints) => {
				throw new Error('Audio could not be got')
			})

			mediaDevicesManager.set('audioInputId', 'audio-device-2')

			// Wait until getUserMedia(), internally called by
			// MediaDevicesSource when the id is set, finishes.
			await new Promise(process.nextTick)

			// Verify that the error case is handled correctly
			expect(mediaDevicesSource.getOutputTrack('audio')).toBe(null)
			expect(getUserMediaAudioTrack.stop).toHaveBeenCalledTimes(1)
		})

		test('from a device to another device when not allowed', async () => {
			mediaDevicesSource.setAudioAllowed(false)

			await mediaDevicesSource.start(retryNoVideoCallback)

			getUserMediaAudioTrack = newMediaStreamTrackMock('audio-2', 'audio', 'audio-device-2')

			mediaDevicesManager.set('audioInputId', 'audio-device-2')

			expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
			expect(mediaDevicesSource.getOutputTrack('audio')).toBe(null)
		})

		test('from no device to a device', async () => {
			getUserMediaAudioTrack = null
			getUserMediaVideoTrack = null

			try {
				await mediaDevicesSource.start(retryNoVideoCallback)
			} catch (exception) {
				// expected Error: Audio and/or video is required
			}

			getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio', 'audio-device')

			mediaDevicesManager.set('audioInputId', 'audio-device')

			// Wait until getUserMedia(), internally called by
			// MediaDevicesSource when the id is set, finishes.
			await new Promise(process.nextTick)

			expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(2)
			expect(mediaDevicesSource.getOutputTrack('audio')).toBe(getUserMediaAudioTrack)
			expect(getUserMediaAudioTrack.stop).not.toHaveBeenCalled()
		})

		test('from no device to a device but track could not be got', async () => {
			getUserMediaAudioTrack = null
			getUserMediaVideoTrack = null

			try {
				await mediaDevicesSource.start(retryNoVideoCallback)
			} catch (exception) {
				// expected Error: Audio and/or video is required
			}

			mediaDevicesManager.getUserMedia.mockImplementationOnce(async (constraints) => {
				throw new Error('Audio could not be got')
			})

			mediaDevicesManager.set('audioInputId', 'audio-device')

			// Wait until getUserMedia(), internally called by
			// MediaDevicesSource when the id is set, finishes.
			await new Promise(process.nextTick)

			expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(2)
			expect(mediaDevicesSource.getOutputTrack('audio')).toBe(null)
		})

		test('from no device to a device when not allowed', async () => {
			getUserMediaAudioTrack = null
			getUserMediaVideoTrack = null

			try {
				await mediaDevicesSource.start(retryNoVideoCallback)
			} catch (exception) {
				// expected Error: Audio and/or video is required
			}

			mediaDevicesSource.setAudioAllowed(false)

			getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio', 'audio-device')

			mediaDevicesManager.set('audioInputId', 'audio-device')

			expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
			expect(mediaDevicesSource.getOutputTrack('audio')).toBe(null)
		})

		test('several times in a row before the track for the first one was got', async () => {
			await mediaDevicesSource.start(retryNoVideoCallback)

			const originalGetUserMediaAudioTrack = getUserMediaAudioTrack

			getUserMediaAudioTrack = newMediaStreamTrackMock('audio-2', 'audio', 'audio-device-2')

			mediaDevicesManager.set('audioInputId', 'audio-device-2')

			const firstChangedGetUserMediaAudioTrack = getUserMediaAudioTrack

			getUserMediaAudioTrack = newMediaStreamTrackMock('audio-3', 'audio', 'audio-device-3')

			mediaDevicesManager.set('audioInputId', 'audio-device-3')

			getUserMediaAudioTrack = newMediaStreamTrackMock('audio-4', 'audio', 'audio-device-4')

			mediaDevicesManager.set('audioInputId', 'audio-device-4')

			getUserMediaAudioTrack = newMediaStreamTrackMock('audio-5', 'audio', 'audio-device-5')

			mediaDevicesManager.set('audioInputId', 'audio-device-5')

			getUserMediaAudioTrack = newMediaStreamTrackMock('audio-6', 'audio', 'audio-device-6')

			mediaDevicesManager.set('audioInputId', 'audio-device-6')

			// Wait until getUserMedia(), internally called by
			// MediaDevicesSource when the id is set, finishes.
			await new Promise(process.nextTick)

			expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(3)
			expect(mediaDevicesSource.getOutputTrack('audio')).toBe(getUserMediaAudioTrack)
			expect(getUserMediaAudioTrack.stop).not.toHaveBeenCalled()
			expect(originalGetUserMediaAudioTrack.stop).toHaveBeenCalledTimes(1)
			expect(firstChangedGetUserMediaAudioTrack.stop).toHaveBeenCalledTimes(1)
		})

		test('several times in a row before the track for the first one was got finally setting again the first one', async () => {
			await mediaDevicesSource.start(retryNoVideoCallback)

			const originalGetUserMediaAudioTrack = getUserMediaAudioTrack

			getUserMediaAudioTrack = newMediaStreamTrackMock('audio-2', 'audio', 'audio-device-2')

			mediaDevicesManager.set('audioInputId', 'audio-device-2')

			const firstChangedGetUserMediaAudioTrack = getUserMediaAudioTrack

			getUserMediaAudioTrack = newMediaStreamTrackMock('audio-3', 'audio', 'audio-device-3')

			mediaDevicesManager.set('audioInputId', 'audio-device-3')

			getUserMediaAudioTrack = newMediaStreamTrackMock('audio-4', 'audio', 'audio-device-4')

			mediaDevicesManager.set('audioInputId', 'audio-device-4')

			getUserMediaAudioTrack = newMediaStreamTrackMock('audio-5', 'audio', 'audio-device-5')

			mediaDevicesManager.set('audioInputId', 'audio-device-5')

			mediaDevicesManager.set('audioInputId', 'audio-device-2')

			// Wait until getUserMedia(), internally called by
			// MediaDevicesSource when the id is set, finishes.
			await new Promise(process.nextTick)

			expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(2)
			expect(mediaDevicesSource.getOutputTrack('audio')).toBe(firstChangedGetUserMediaAudioTrack)
			expect(firstChangedGetUserMediaAudioTrack.stop).not.toHaveBeenCalled()
			expect(originalGetUserMediaAudioTrack.stop).toHaveBeenCalledTimes(1)
		})
	})

	describe('allow and disallow audio and video', () => {
		beforeEach(() => {
			getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio')
			getUserMediaVideoTrack = newMediaStreamTrackMock('video', 'video')
		})

		test('disallow and allow again before starting', async () => {
			mediaDevicesManager.set('audioInputId', 'audio-device')

			mediaDevicesSource.setAudioAllowed(false)
			mediaDevicesSource.setAudioAllowed(true)

			expect(mediaDevicesManager.getUserMedia).not.toHaveBeenCalled()
		})

		test('disallow and allow again after stopping', async () => {
			mediaDevicesManager.set('audioInputId', 'audio-device')

			await mediaDevicesSource.start(retryNoVideoCallback)

			mediaDevicesSource.stop()

			mediaDevicesSource.setAudioAllowed(false)
			mediaDevicesSource.setAudioAllowed(true)

			expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
		})

		test('allow while active with a device', async () => {
			mediaDevicesManager.set('audioInputId', 'audio-device')

			mediaDevicesSource.setAudioAllowed(false)

			await mediaDevicesSource.start(retryNoVideoCallback)

			mediaDevicesSource.setAudioAllowed(true)

			// Wait until getUserMedia(), internally called by
			// MediaDevicesSource when allowing the media, finishes.
			await new Promise(process.nextTick)

			expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(2)
			expect(mediaDevicesSource.getOutputTrack('audio')).toBe(getUserMediaAudioTrack)
			expect(getUserMediaAudioTrack.stop).not.toHaveBeenCalled()
		})

		test('allow while active with no device', async () => {
			mediaDevicesManager.set('audioInputId', null)

			mediaDevicesSource.setAudioAllowed(false)

			await mediaDevicesSource.start(retryNoVideoCallback)

			mediaDevicesSource.setAudioAllowed(true)

			expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
			expect(mediaDevicesSource.getOutputTrack('audio')).toBe(null)
		})

		test('allow again while active', async () => {
			mediaDevicesManager.set('audioInputId', 'audio-device')

			await mediaDevicesSource.start(retryNoVideoCallback)

			mediaDevicesSource.setAudioAllowed(true)

			expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
			expect(mediaDevicesSource.getOutputTrack('audio')).toBe(getUserMediaAudioTrack)
			expect(getUserMediaAudioTrack.stop).not.toHaveBeenCalled()
		})

		test('disallow while active with a device', async () => {
			mediaDevicesManager.set('audioInputId', 'audio-device')

			await mediaDevicesSource.start(retryNoVideoCallback)

			mediaDevicesSource.setAudioAllowed(false)

			expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
			expect(mediaDevicesSource.getOutputTrack('audio')).toBe(null)
			expect(getUserMediaAudioTrack.stop).toHaveBeenCalledTimes(1)
		})

		test('disallow while active with no device', async () => {
			mediaDevicesManager.set('audioInputId', null)

			await mediaDevicesSource.start(retryNoVideoCallback)

			mediaDevicesSource.setAudioAllowed(false)

			expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
			expect(mediaDevicesSource.getOutputTrack('audio')).toBe(null)
		})

		test('disallow again while active', async () => {
			mediaDevicesManager.set('audioInputId', 'audio-device')

			await mediaDevicesSource.start(retryNoVideoCallback)

			mediaDevicesSource.setAudioAllowed(false)
			mediaDevicesSource.setAudioAllowed(false)

			expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(1)
			expect(mediaDevicesSource.getOutputTrack('audio')).toBe(null)
			expect(getUserMediaAudioTrack.stop).toHaveBeenCalledTimes(1)
		})
	})

	describe('stop', () => {
		test('with audio and video tracks', async () => {
			getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio')
			getUserMediaVideoTrack = newMediaStreamTrackMock('video', 'video')

			await mediaDevicesSource.start(retryNoVideoCallback)

			mediaDevicesSource.stop()

			expect(mediaDevicesSource.getOutputTrack('audio')).toBe(null)
			expect(mediaDevicesSource.getOutputTrack('video')).toBe(null)
			expect(getUserMediaAudioTrack.stop).toHaveBeenCalledTimes(1)
			expect(getUserMediaVideoTrack.stop).toHaveBeenCalledTimes(1)
			expect(mediaDevicesManager.off).toHaveBeenCalledTimes(2)
			expect(mediaDevicesManager.off).toHaveBeenNthCalledWith(1, 'change:audioInputId', mediaDevicesSource._handleAudioInputIdChangedBound)
			expect(mediaDevicesManager.off).toHaveBeenNthCalledWith(2, 'change:videoInputId', mediaDevicesSource._handleVideoInputIdChangedBound)
		})

		test('with audio track', async () => {
			getUserMediaAudioTrack = newMediaStreamTrackMock('audio', 'audio')

			await mediaDevicesSource.start(retryNoVideoCallback)

			mediaDevicesSource.stop()

			expect(mediaDevicesSource.getOutputTrack('audio')).toBe(null)
			expect(getUserMediaAudioTrack.stop).toHaveBeenCalledTimes(1)
			expect(mediaDevicesManager.off).toHaveBeenCalledTimes(2)
			expect(mediaDevicesManager.off).toHaveBeenNthCalledWith(1, 'change:audioInputId', mediaDevicesSource._handleAudioInputIdChangedBound)
			expect(mediaDevicesManager.off).toHaveBeenNthCalledWith(2, 'change:videoInputId', mediaDevicesSource._handleVideoInputIdChangedBound)
		})

		test('with video track', async () => {
			getUserMediaVideoTrack = newMediaStreamTrackMock('video', 'video')

			await mediaDevicesSource.start(retryNoVideoCallback)

			mediaDevicesSource.stop()

			expect(mediaDevicesSource.getOutputTrack('video')).toBe(null)
			expect(getUserMediaVideoTrack.stop).toHaveBeenCalledTimes(1)
			expect(mediaDevicesManager.off).toHaveBeenCalledTimes(2)
			expect(mediaDevicesManager.off).toHaveBeenNthCalledWith(1, 'change:audioInputId', mediaDevicesSource._handleAudioInputIdChangedBound)
			expect(mediaDevicesManager.off).toHaveBeenNthCalledWith(2, 'change:videoInputId', mediaDevicesSource._handleVideoInputIdChangedBound)
		})

		test('with no tracks', async () => {
			try {
				await mediaDevicesSource.start(retryNoVideoCallback)
			} catch (exception) {
				// expected Error: Audio and/or video is required
			}

			mediaDevicesSource.stop()

			expect(mediaDevicesManager.off).toHaveBeenCalledTimes(2)
			expect(mediaDevicesManager.off).toHaveBeenNthCalledWith(1, 'change:audioInputId', mediaDevicesSource._handleAudioInputIdChangedBound)
			expect(mediaDevicesManager.off).toHaveBeenNthCalledWith(2, 'change:videoInputId', mediaDevicesSource._handleVideoInputIdChangedBound)
		})
	})

	test('requests a replacement microphone after a browser-ended track', async () => {
		mediaDevicesManager.set('audioInputId', 'audio-device')
		const initialTrack = newMediaStreamTrackMock('initial-audio', 'audio')
		getUserMediaAudioTrack = initialTrack
		mediaDevicesSource.setVideoAllowed(false)
		await mediaDevicesSource.start(retryNoVideoCallback)

		getUserMediaAudioTrack = newMediaStreamTrackMock('replacement-audio', 'audio')
		initialTrack._endedEventHandlers.slice().forEach((handler) => handler())
		expect(mediaDevicesSource.getOutputTrack('audio')).toBe(null)
		await new Promise(process.nextTick)

		expect(mediaDevicesManager.getUserMedia).toHaveBeenCalledTimes(2)
		expect(mediaDevicesManager.getUserMedia).toHaveBeenLastCalledWith({ audio: true }, 'callended')
		expect(mediaDevicesSource.getOutputTrack('audio')).toBe(getUserMediaAudioTrack)
	})

	// NAS_CLOUD#279: перезахват после ended не кладёт дорожку в уже остановленный источник
	test('перезахват видео после stop() гасит новую дорожку', async () => {
		const firstTrack = newMediaStreamTrackMock('video', 'video')
		getUserMediaVideoTrack = firstTrack
		await mediaDevicesSource.start(retryNoVideoCallback)

		const lateTrack = newMediaStreamTrackMock('video', 'video')
		let answer
		mediaDevicesManager.getUserMedia.mockImplementationOnce(() => new Promise((resolve) => {
			answer = () => {
				const stream = newMediaStreamMock('late')
				stream._tracks.push(lateTrack)
				resolve(stream)
			}
		}))

		firstTrack._endedEventHandlers.forEach((handler) => handler())
		mediaDevicesSource.stop()
		answer()
		await new Promise((resolve) => setTimeout(resolve))

		expect(lateTrack.stop).toHaveBeenCalledTimes(1)
		expect(mediaDevicesSource.getOutputTrack('video')).toBe(null)
	})

	// NAS_CLOUD#279 п.5: после 3 перезахватов за 10 с больше не перезахватываем, даже когда окно сдвинулось
	test('ограничитель перезахвата не скользящий: после 3 — стоп до start()', async () => {
		vi.useFakeTimers()
		const track = newMediaStreamTrackMock('video', 'video')
		getUserMediaVideoTrack = track
		await mediaDevicesSource.start(retryNoVideoCallback)
		const handler = vi.spyOn(mediaDevicesSource, '_handleVideoInputIdChangedBound').mockImplementation(() => {})
		const end = () => {
			mediaDevicesSource._setOutputTrack('video', track)
			mediaDevicesSource._removeTrackWhenEnded(track)
		}
		end()
		end()
		end()
		end()
		expect(handler).toHaveBeenCalledTimes(3)
		vi.advanceTimersByTime(11000)
		end()
		expect(handler).toHaveBeenCalledTimes(3)
		vi.useRealTimers()
	})

	// NAS_CLOUD#239: вне Chromium камера сразу открывается в размере качества HIGH, без второго скачка
	test('стартовые ограничения видео вне Chromium = HIGH без нижних границ', () => {
		const constraints = { audio: true, video: true }
		new MediaDevicesSource()._adjustVideoConstraintsForChromium(constraints)
		expect(constraints.video).toEqual(START_VIDEO_CONSTRAINTS)
		expect(constraints.video.width.min).toBeUndefined()
		const off = { video: false }
		new MediaDevicesSource()._adjustVideoConstraintsForChromium(off)
		expect(off.video).toBe(false)
	})
})
