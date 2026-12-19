/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
// ket4tec (NAS_CLOUD#114): рисунок сохраняется сам при закрытии доски и конце показа
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sig = vi.hoisted(() => ({ getSessionId: () => 'me', doSend: vi.fn(), on: vi.fn(), off: vi.fn() }))
const toast = vi.hoisted(() => ({ showError: vi.fn() }))
vi.mock('@nextcloud/dialogs', () => toast)
vi.mock('@nextcloud/router', () => ({ generateOcsUrl: (u) => u }))
vi.mock('../../../store/index.js', () => ({ default: { getters: {} } }))
vi.mock('../../../stores/actor.ts', () => ({ useActorStore: () => ({}) }))
vi.mock('../../../stores/token.ts', () => ({ useTokenStore: () => ({ token: 'tok' }) }))
vi.mock('../../../utils/k4log.js', () => ({ k4log: vi.fn() }))
vi.mock('../../../utils/webrtc/index.js', () => ({
	beforeLeaveCall: {},
	callParticipantCollection: { callParticipantModels: [], get: () => null },
	k4drawSignaling: () => sig,
}))

import { endShow, myShow, onDraw, openBoard, requestCloseBoard, sendSnap, setAutoSnap, setColor, startShow, state, strokeEnd, strokePoint, strokeStart, PALETTE } from './useDrawing.js'

function draw() {
	const show = window.__k4draw.shows.get(state.keys.me)
	strokeEnd(show, strokeStart(show, 'marker', [0.1, 0.1], 0.5))
	return show
}
const snapNow = vi.fn(async () => {
	sendSnap(1) // как успешный shoot()
	return true
})

describe('автосохранение рисунка (NAS_CLOUD#114)', () => {
	beforeEach(() => {
		snapNow.mockClear()
		setAutoSnap(snapNow)
		state.big = 'me'
	})
	afterEach(async () => {
		state.mode = false
		window.__k4draw.shows.get(state.keys.me)?.k.includes(':b') ? (await requestCloseBoard()) : await endShow()
	})

	it('закрытие доски с новым рисунком: снимок, затем закрытие', async () => {
		openBoard(1.5)
		draw()
		await requestCloseBoard()
		expect(snapNow).toHaveBeenCalledTimes(1)
		expect(state.board).toBe(null)
	})

	it('доска без изменений после снимка: закрывается без снимка', async () => {
		openBoard(1.5)
		draw()
		const show = window.__k4draw.shows.get(state.keys.me)
		sendSnap(1)
		expect(show.dirty).toBe(false)
		await requestCloseBoard()
		expect(snapNow).not.toHaveBeenCalled()
		expect(state.board).toBe(null)
	})

	it('пустая доска: без снимка', async () => {
		openBoard(1.5)
		await requestCloseBoard()
		expect(snapNow).not.toHaveBeenCalled()
	})

	it('конец показа с пометками: снимок до того, как они пропадут', async () => {
		startShow()
		draw()
		await endShow()
		expect(snapNow).toHaveBeenCalledTimes(1)
		expect(window.__k4draw.shows.get(state.keys.me)).toBeUndefined()
	})

	it('конец показа без пометок: без снимка', async () => {
		startShow()
		await endShow()
		expect(snapNow).not.toHaveBeenCalled()
	})

	it('сбой снимка при закрытии: доска остаётся, тост; повторное «Закрыть» закрывает без сохранения', async () => {
		openBoard(1.5)
		draw()
		toast.showError.mockClear()
		snapNow.mockResolvedValueOnce(false)
		await requestCloseBoard()
		expect(state.board).toBe('me')
		expect(toast.showError).toHaveBeenCalledTimes(1)
		await requestCloseBoard()
		expect(snapNow).toHaveBeenCalledTimes(1) // второй раз не пробуем
		expect(state.board).toBe(null)
	})

	it('после сбоя новый штрих: снова пробуем сохранить', async () => {
		openBoard(1.5)
		draw()
		snapNow.mockResolvedValueOnce(false)
		await requestCloseBoard()
		expect(state.board).toBe('me')
		draw()
		await requestCloseBoard() // успешный снимок -> закрылась
		expect(snapNow).toHaveBeenCalledTimes(2)
		expect(state.board).toBe(null)
	})

	it('после сбоя успешный снимок сбрасывает отметку: следующий сбой снова держит доску', async () => {
		openBoard(1.5)
		draw()
		snapNow.mockResolvedValueOnce(false)
		await requestCloseBoard()
		sendSnap(2) // доска сохранена другим путём (кнопка снимка)
		draw()
		snapNow.mockResolvedValueOnce(false)
		await requestCloseBoard()
		expect(state.board).toBe('me') // не закрылась «по отметке»
		await requestCloseBoard()
		expect(state.board).toBe(null)
	})

	it('указка после сбоя не сбрасывает отметку: второе «Закрыть» закрывает без попытки', async () => {
		openBoard(1.5)
		draw()
		snapNow.mockResolvedValueOnce(false)
		await requestCloseBoard()
		const show = window.__k4draw.shows.get(state.keys.me)
		strokeEnd(show, strokeStart(show, 'laser', [0.2, 0.2], 0.5))
		await requestCloseBoard()
		expect(snapNow).toHaveBeenCalledTimes(1)
		expect(state.board).toBe(null)
	})

	it('снимок уже идёт (двойной клик): ни тоста, ни отметки, ни закрытия; потом работает как обычно', async () => {
		openBoard(1.5)
		draw()
		toast.showError.mockClear()
		let busy = true
		setAutoSnap(snapNow, () => busy)
		await requestCloseBoard()
		expect(toast.showError).not.toHaveBeenCalled()
		expect(snapNow).not.toHaveBeenCalled()
		expect(state.board).toBe('me')
		busy = false
		await requestCloseBoard()
		expect(snapNow).toHaveBeenCalledTimes(1)
		expect(state.board).toBe(null)
	})
})

describe('pen color changes', () => {
	afterEach(async () => {
		state.board && await requestCloseBoard()
	})

	it('emits the active show so connected bridges can refresh their color state', () => {
		openBoard(1.5)
		const listener = vi.fn()
		const off = onDraw(listener)
		setColor(PALETTE[2])
		expect(listener).toHaveBeenCalledWith({ t: 'color', show: myShow() })
		off()
	})
})

describe('длинный жест указки (NAS_CLOUD#110 В7)', () => {
	beforeEach(() => {
		vi.useFakeTimers()
		sig.doSend.mockClear()
		startShow()
	})
	afterEach(async () => {
		vi.useRealTimers()
		state.mode = false
		await endShow()
	})

	it('оставляет последние 2000 точек указки, не меняя лимит маркера', () => {
		const show = window.__k4draw.shows.get(state.keys.me)
		const laser = strokeStart(show, 'laser', [0, 0])
		for (let i = 1; i <= 2050; i++) {
			strokePoint(show, laser, [i / 3000, i / 3000])
		}
		expect(laser.pts).toHaveLength(2000)
		expect(laser.pts.at(-1)).toEqual([0.6833, 0.6833])

		const marker = strokeStart(show, 'marker', [0, 0])
		for (let i = 1; i <= 2050; i++) {
			strokePoint(show, marker, [i / 3000, i / 3000])
		}
		expect(marker.pts).toHaveLength(2000)
		expect(marker.pts.at(-1)).toEqual([0.6663, 0.6663])
	})

	it('передаёт обновления за пределом 2000 точек одного удержания', async () => {
		const show = window.__k4draw.shows.get(state.keys.me)
		const laser = strokeStart(show, 'laser', [0, 0])
		for (let batch = 0; batch < 33; batch++) {
			for (let i = 0; i < 64; i++) {
				const point = (batch * 64 + i + 1) / 3000
				strokePoint(show, laser, [point, point])
			}
			await vi.advanceTimersByTimeAsync(33)
		}
		const packets = sig.doSend.mock.calls.map(([request]) => request.message.data)
		const sentPoints = packets.filter((packet) => packet.op === 'p').reduce((total, packet) => total + packet.pts.length / 2, 0)
		expect(sentPoints).toBeGreaterThan(2000)
		expect(packets.filter((packet) => packet.op === 'p').every((packet) => packet.pts.length <= 128)).toBe(true)
	})
})
