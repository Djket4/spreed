/**
 * SPDX-FileCopyrightText: 2026 Ket4tec
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import OutgoingAudioRecovery from './OutgoingAudioRecovery.js'

function report(n, { packets = 0, bytes = 0, energy = n * 0.003, duration = n * 3 } = {}) {
	return new Map([
		['out', { id: 'out', type: 'outbound-rtp', kind: 'audio', mediaSourceId: 'source', timestamp: n * 3000, packetsSent: packets, bytesSent: bytes }],
		['source', { id: 'source', type: 'media-source', kind: 'audio', totalAudioEnergy: energy, totalSamplesDuration: duration }],
	])
}

describe('bounded outgoing audio diagnosis', () => {
	let pc, sender, track, current, recover, log, monitor, n
	beforeEach(() => {
		vi.useFakeTimers()
		n = 0
		pc = new EventTarget()
		track = {}
		sender = { getStats: vi.fn(async () => report(++n)) }
		current = { pc, sender, track }
		recover = vi.fn()
		log = vi.fn()
		monitor = new OutgoingAudioRecovery(() => current, recover, log)
		monitor.start()
	})
	afterEach(() => {
		monitor.stop()
		vi.useRealTimers()
	})

	test('recovers once only after two audio-active zero-packet windows', async () => {
		await vi.advanceTimersByTimeAsync(8999)
		expect(recover).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		expect(recover).toHaveBeenCalledOnce()
		expect(log).toHaveBeenCalledWith('stall')
		await vi.advanceTimersByTimeAsync(30000)
		expect(recover).toHaveBeenCalledOnce()
	})

	test.each(['packets', 'bytes', 'silence', 'missing statistics'])('does not recover on %s', async (condition) => {
		sender.getStats = vi.fn(async () => {
			n++
			if (condition === 'missing statistics') {
				return new Map()
			}
			return report(n, {
				packets: condition === 'packets' ? n : 0,
				bytes: condition === 'bytes' ? n : 0,
				energy: condition === 'silence' ? 0 : n * 0.003,
			})
		})
		await vi.advanceTimersByTimeAsync(30000)
		expect(recover).not.toHaveBeenCalled()
	})

	test('resets the evidence after connection or negotiation state changes', async () => {
		await vi.advanceTimersByTimeAsync(6000)
		pc.dispatchEvent(new Event('iceconnectionstatechange'))
		await vi.advanceTimersByTimeAsync(6000)
		expect(recover).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(3000)
		expect(recover).toHaveBeenCalledOnce()
		const valid = recover.mock.calls[0][0]
		expect(valid()).toBe(true)
		pc.dispatchEvent(new Event('signalingstatechange'))
		expect(valid()).toBe(false)
	})

	test('stops and removes state listeners if getStats never resolves', async () => {
		sender.getStats = vi.fn(() => new Promise(() => {}))
		const remove = vi.spyOn(pc, 'removeEventListener')
		await vi.advanceTimersByTimeAsync(31000)
		expect(monitor.stopped).toBe(true)
		expect(remove).toHaveBeenCalledTimes(3)
		expect(recover).not.toHaveBeenCalled()
	})

	test('does not use evidence from a changed sender or unavailable connection', async () => {
		await vi.advanceTimersByTimeAsync(6000)
		current = null
		await vi.advanceTimersByTimeAsync(3000)
		current = { pc, sender, track: {} }
		await vi.advanceTimersByTimeAsync(6000)
		expect(recover).not.toHaveBeenCalled()
	})
})
