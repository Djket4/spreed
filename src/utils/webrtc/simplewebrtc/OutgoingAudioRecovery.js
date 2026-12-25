/**
 * SPDX-FileCopyrightText: 2026 Ket4tec
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

// Only diagnose an established sender. A positive energy delta distinguishes
// active audio from DTX/silence; absent browser statistics never trigger repair.
const INTERVAL = 3000
const MAX_SAMPLES = 10
const MIN_MEAN_SQUARE = 0.0001

/** Bounded observation after a user unmute. */
export default class OutgoingAudioRecovery {
	constructor(getCandidate, recover, log) {
		this.getCandidate = getCandidate
		this.recover = recover
		this.log = log
		this.samples = 0
		this.epoch = 0
		this.stalls = 0
		this.onStateChange = () => {
			this.epoch++
			this.previous = null
			this.stalls = 0
		}
	}

	start() {
		this.deadline = setTimeout(() => {
			this.log(this.observed || 'unconfirmed')
			this.stop()
		}, INTERVAL * MAX_SAMPLES + 1000)
		this.timer = setTimeout(() => this.tick(), INTERVAL)
	}

	stop() {
		this.stopped = true
		clearTimeout(this.timer)
		clearTimeout(this.deadline)
		this.detach()
	}

	detach() {
		if (this.pc) {
			for (const name of ['iceconnectionstatechange', 'connectionstatechange', 'signalingstatechange']) {
				this.pc.removeEventListener(name, this.onStateChange)
			}
		}
		this.pc = null
	}

	async tick() {
		if (this.stopped) {
			return
		}
		this.samples++
		const candidate = this.getCandidate()
		if (!candidate) {
			this.observed = 'waiting'
			this.detach()
			this.onStateChange()
		} else {
			const { pc, sender, track, sourceTrack, deviceId } = candidate
			if (this.pc !== pc || this.sender !== sender || this.track !== track || this.sourceTrack !== sourceTrack || this.deviceId !== deviceId) {
				this.detach()
				this.pc = pc
				this.sender = sender
				this.track = track
				this.sourceTrack = sourceTrack
				this.deviceId = deviceId
				this.onStateChange()
				for (const name of ['iceconnectionstatechange', 'connectionstatechange', 'signalingstatechange']) {
					pc.addEventListener(name, this.onStateChange)
				}
			}
			const epoch = this.epoch
			try {
				const stats = await sender.getStats()
				const current = this.getCandidate()
				if (!this.stopped && epoch === this.epoch && current?.pc === pc && current.sender === sender && current.track === track && current.sourceTrack === sourceTrack && current.deviceId === deviceId) {
					const sample = this.readStats(stats)
					if (!sample) {
						this.observed = 'stats_missing'
					}
					if (sample && this.previous && sample.id === this.previous.id && sample.sourceId === this.previous.sourceId) {
						const elapsed = sample.time - this.previous.time
						const duration = sample.duration - this.previous.duration
						const energy = sample.energy - this.previous.energy
						const stalled = elapsed >= 2000 && duration >= 1 && energy >= 0
							&& energy / duration >= MIN_MEAN_SQUARE
							&& sample.packets === this.previous.packets && sample.bytes === this.previous.bytes
						this.observed = sample.packets > this.previous.packets ? 'packets_flowing' : 'no_confirmation'
						this.stalls = stalled ? this.stalls + 1 : 0
						if (this.stalls >= 2) {
							this.log('stall')
							// Keep the state listeners until the asynchronous capture commits.
							const stillValid = () => {
								const next = this.getCandidate()
								return !this.stopped && epoch === this.epoch && next?.pc === pc && next.sender === sender && next.track === track && next.sourceTrack === sourceTrack && next.deviceId === deviceId
							}
							this.timer = setTimeout(() => this.stop(), 10000)
							this.recover(stillValid)
							return
						}
					} else {
						this.stalls = 0
					}
					this.previous = sample
				} else {
					this.onStateChange()
				}
			} catch {
				this.onStateChange()
			}
		}
		if (!this.stopped && this.samples < MAX_SAMPLES) {
			this.timer = setTimeout(() => this.tick(), INTERVAL)
		} else {
			if (!this.stopped) {
				this.log(this.observed || 'unconfirmed')
			}
			this.stop()
		}
	}

	readStats(stats) {
		const reports = Array.from(stats.values())
		const outgoing = reports.filter((item) => item.type === 'outbound-rtp' && (item.kind || item.mediaType) === 'audio' && !item.isRemote)
		if (outgoing.length !== 1) {
			return null
		}
		const rtp = outgoing[0]
		const source = reports.find((item) => item.id === rtp.mediaSourceId && item.type === 'media-source' && item.kind === 'audio')
		if (!source || !rtp.id || !rtp.mediaSourceId || ![rtp.timestamp, rtp.packetsSent, rtp.bytesSent, source.totalAudioEnergy, source.totalSamplesDuration].every(Number.isFinite)) {
			return null
		}
		return { id: rtp.id, sourceId: rtp.mediaSourceId, time: rtp.timestamp, packets: rtp.packetsSent, bytes: rtp.bytesSent, energy: source.totalAudioEnergy, duration: source.totalSamplesDuration }
	}
}
