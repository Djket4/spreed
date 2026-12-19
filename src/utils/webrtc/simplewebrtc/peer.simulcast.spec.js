/**
 * SPDX-FileCopyrightText: 2026 Ket4tec
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import Peer from './peer.js'
import { SIMULCAST } from '../../../constants.ts'

describe('camera simulcast selection', () => {
	let peer
	beforeEach(() => {
		vi.useFakeTimers()
		peer = Object.assign(Object.create(Peer.prototype), {
			type: 'video', receiverOnly: true, send: vi.fn(),
			pc: { signalingState: 'stable', connectionState: 'connected', close: vi.fn() },
			parent: { off: vi.fn(), emit: vi.fn() }, handleStreamRemoved: vi.fn(),
		})
	})
	afterEach(() => vi.useRealTimers())
	const select = (spatial, temporal = 2) => peer.selectSimulcastStream(spatial, temporal)

	test('repeats a quick LOW to HIGH exactly once; ordinary duplicates remain suppressed', () => {
		select(SIMULCAST.LOW)
		vi.advanceTimersByTime(739)
		select(SIMULCAST.HIGH)
		select(SIMULCAST.HIGH)
		expect(peer.send).toHaveBeenCalledTimes(2)
		vi.advanceTimersByTime(1500)
		expect(peer.send).toHaveBeenLastCalledWith('selectStream', { substream: SIMULCAST.HIGH, temporal: 2 })
		expect(peer.send).toHaveBeenCalledTimes(3)
		vi.advanceTimersByTime(5000)
		expect(peer.send).toHaveBeenCalledTimes(3)
	})

	test('cancels the pending retry when spatial or temporal quality changes', () => {
		select(SIMULCAST.LOW)
		select(SIMULCAST.HIGH)
		select(SIMULCAST.MEDIUM)
		vi.advanceTimersByTime(1500)
		expect(peer.send).toHaveBeenCalledTimes(3)
		select(SIMULCAST.LOW)
		select(SIMULCAST.HIGH)
		select(SIMULCAST.HIGH, 1)
		vi.advanceTimersByTime(1500)
		expect(peer.send).toHaveBeenCalledTimes(6)
	})

	test('cancels on end and never retries a closed connection', () => {
		select(SIMULCAST.LOW)
		select(SIMULCAST.HIGH)
		peer.end()
		vi.advanceTimersByTime(1500)
		expect(peer.send).toHaveBeenCalledTimes(2)
		select(SIMULCAST.LOW)
		select(SIMULCAST.HIGH)
		peer.pc.signalingState = 'closed'
		vi.advanceTimersByTime(1500)
		expect(peer.send).toHaveBeenCalledTimes(4)
	})

	test('does not retry slow changes, other transitions, screen or sending peers', () => {
		select(SIMULCAST.LOW)
		vi.advanceTimersByTime(2000)
		select(SIMULCAST.HIGH)
		select(SIMULCAST.MEDIUM)
		select(SIMULCAST.HIGH)
		peer.type = 'screen'
		select(SIMULCAST.LOW)
		select(SIMULCAST.HIGH)
		peer.type = 'video'
		peer.receiverOnly = false
		select(SIMULCAST.LOW)
		select(SIMULCAST.HIGH)
		vi.advanceTimersByTime(2000)
		expect(peer.send).toHaveBeenCalledTimes(8)
	})
})
