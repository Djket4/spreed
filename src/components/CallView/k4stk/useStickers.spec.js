/**
 * SPDX-FileCopyrightText: 2026 KET4TEC contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { clear, pick, setTtl, state } from './useStickers.js'

vi.mock('../k4draw/useDrawing.js', () => ({ canDraw: () => true }))
vi.mock('../../../utils/webrtc/index.js', () => ({ k4drawSignaling: () => null }))

describe('phone GIF duration', () => {
	beforeEach(() => {
		vi.useFakeTimers()
		state.hpb = true
	})
	afterEach(() => {
		clear(false)
		vi.useRealTimers()
		localStorage.removeItem('k4stk.ttl')
	})

	test('uses five seconds even for a twelve-second GIF', () => {
		expect(state.phoneTtl).toBe(5)
		pick('g', 'g/08', true)
		vi.advanceTimersByTime(4999)
		expect(state.mine?.id).toBe('g/08')
		vi.advanceTimersByTime(1)
		expect(state.mine).toBeNull()
	})

	test('respects manual duration and indefinite selection', () => {
		setTtl(3)
		pick('g', 'g/01', true)
		vi.advanceTimersByTime(3000)
		expect(state.mine).toBeNull()
		setTtl(0)
		pick('g', 'g/08', true)
		vi.advanceTimersByTime(15000)
		expect(state.mine?.until).toBe(0)
		pick('g', 'g/08', true)
		expect(state.mine).toBeNull()
	})
})
