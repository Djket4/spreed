/**
 * SPDX-FileCopyrightText: 2026 Ket4tec
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { afterEach, expect, test, vi } from 'vitest'

vi.mock('../../browserCheck.ts', async (importOriginal) => ({ ...await importOriginal(), isIOS: true }))
import MediaDevicesSource from '../../media/pipeline/MediaDevicesSource.js'
import TrackEnabler from '../../media/pipeline/TrackEnabler.js'
import TrackToStream from '../../media/pipeline/TrackToStream.js'
import { mediaDevicesManager } from '../index.js'
import LocalMedia from './localmedia.js'
import Peer from './peer.js'

class Stream {
	constructor(tracks = []) { this.tracks = [...tracks] }
	addTrack(track) { this.tracks.push(track) }
	removeTrack(track) { this.tracks = this.tracks.filter((item) => item !== track) }
	getTracks() { return this.tracks }
	getAudioTracks() { return this.tracks.filter((item) => item.kind === 'audio') }
	getVideoTracks() { return [] }
}
function audioTrack() {
	return { kind: 'audio', readyState: 'live', enabled: true, muted: false, addEventListener: vi.fn(), removeEventListener: vi.fn(), stop: vi.fn() }
}
function stats(n, packets) {
	return new Map([
		['out', { id: 'out', type: 'outbound-rtp', kind: 'audio', mediaSourceId: 'source', timestamp: n * 3000, packetsSent: packets, bytesSent: packets * 10 }],
		['source', { id: 'source', type: 'media-source', kind: 'audio', totalAudioEnergy: n * 0.003, totalSamplesDuration: n * 3 }],
	])
}

afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

test.each(['stalled', 'sending', 'muted pending', 'connection lost pending', 'device changed pending'])('localmedia installs a new track through the real peer sender queue: %s', async (mode) => {
	vi.useFakeTimers()
	vi.stubGlobal('MediaStream', Stream)
	const old = audioTrack()
	const replacement = audioTrack()
	let deviceId = 'mic'
	vi.spyOn(mediaDevicesManager, 'get').mockImplementation(() => deviceId)
	let resolveCapture
	const capture = vi.spyOn(mediaDevicesManager, 'getUserMedia')
	if (mode.endsWith('pending')) {
		capture.mockReturnValue(new Promise((resolve) => {
			resolveCapture = resolve
		}))
	} else {
		capture.mockResolvedValue(new Stream([replacement]))
	}
	const source = new MediaDevicesSource()
	source._active = true
	const enabler = new TrackEnabler()
	const sink = new TrackToStream()
	sink.addInputTrackSlot('audio')
	source.connectTrackSink('audio', enabler)
	enabler.connectTrackSink('default', sink, 'audio')
	source._setOutputTrack('audio', old)
	let n = 0
	const sender = {
		track: old,
		getStats: vi.fn(async () => stats(++n, mode === 'sending' ? n : 0)),
		replaceTrack: vi.fn(async (track) => { sender.track = track }),
	}
	const pc = new EventTarget()
	Object.assign(pc, {
		iceConnectionState: 'connected',
		connectionState: 'connected',
		signalingState: 'stable',
		getTransceivers: () => [{ sender, currentDirection: 'sendonly' }],
		getSenders: () => [sender],
		addTrack: vi.fn(),
	})
	const peer = Object.create(Peer.prototype)
	Object.assign(peer, { pc, type: 'video', receiverOnly: false, closed: false, _pendingReplaceTracksQueue: [], _processPendingReplaceTracksPromise: null })
	const local = Object.create(LocalMedia.prototype)
	Object.assign(local, {
		_localMediaActive: true,
		_audioTrackEnabler: enabler,
		_mediaDevicesSource: source,
		_trackToSentStream: sink,
		peers: [peer],
		emit: vi.fn((name, ...args) => {
			if (name === 'sentTrackReplaced') {
				peer.handleSentTrackReplaced(...args)
			}
		}),
	})
	sink.on('trackReplaced', (...args) => local._handleTrackReplaced(...args))
	local.unmute(true)
	await vi.advanceTimersByTimeAsync(9000)
	if (mode.endsWith('pending')) {
		if (mode === 'muted pending') {
			local.mute()
		} else if (mode === 'connection lost pending') {
			pc.iceConnectionState = 'disconnected'
			pc.dispatchEvent(new Event('iceconnectionstatechange'))
		} else {
			deviceId = 'other-mic'
		}
		resolveCapture(new Stream([replacement]))
		await vi.advanceTimersByTimeAsync(0)
		expect(replacement.stop).toHaveBeenCalledOnce()
		expect(sender.replaceTrack).not.toHaveBeenCalled()
	} else if (mode === 'stalled') {
		expect(capture).toHaveBeenCalledOnce()
		expect(sender.replaceTrack).toHaveBeenCalledWith(replacement)
		expect(sender.track).toBe(replacement)
	} else {
		expect(capture).not.toHaveBeenCalled()
		expect(sender.replaceTrack).not.toHaveBeenCalled()
	}
	local._audioRtpRecovery.stop()
	source.stop()
})
