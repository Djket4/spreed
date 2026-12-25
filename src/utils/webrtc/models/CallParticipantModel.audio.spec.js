/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { describe, expect, it, vi } from 'vitest'
import { SIMULCAST } from '../../../constants.ts'
import { CallParticipantModel } from './CallParticipantModel.js'

describe('audio protection simulcast', () => {
	it('caps selection while preserving subsequent layout requests and restores the latest', () => {
		const peer = { enableSimulcast: true, selectSimulcastStream: vi.fn() }
		const model = new CallParticipantModel({ peerId: 'p', webRtc: { on: vi.fn() } })
		model.set('peer', peer)
		model.setSimulcastVideoQuality(SIMULCAST.HIGH, SIMULCAST.HIGH)
		model.setK4AudioProtection(true)
		expect(peer.selectSimulcastStream).toHaveBeenLastCalledWith(SIMULCAST.MEDIUM, SIMULCAST.HIGH)
		model.setSimulcastVideoQuality(SIMULCAST.LOW, SIMULCAST.HIGH)
		expect(peer.selectSimulcastStream).toHaveBeenLastCalledWith(SIMULCAST.LOW, SIMULCAST.HIGH)
		model.setSimulcastVideoQuality(SIMULCAST.HIGH, SIMULCAST.HIGH)
		model.setK4AudioProtection(false)
		expect(peer.selectSimulcastStream).toHaveBeenLastCalledWith(SIMULCAST.HIGH, SIMULCAST.HIGH)
	})
})
