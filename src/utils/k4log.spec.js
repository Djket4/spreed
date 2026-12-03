/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/axios', () => ({ default: { post: vi.fn(() => Promise.resolve({})) } }))
vi.mock('@nextcloud/auth', () => ({ getRequestToken: () => 'x' }))
vi.mock('@nextcloud/router', () => ({ generateOcsUrl: (u) => u }))

import axios from '@nextcloud/axios'
import { _k4buf, _k4split, k4log, startK4Log, stopK4Log } from './k4log.js'

describe('k4log', () => {
	beforeEach(() => {
		stopK4Log()
		_k4buf().length = 0
		axios.post.mockClear()
	})

	it('no-op вне звонка', () => {
		k4log('a', 1)
		expect(_k4buf()).toHaveLength(0)
	})

	it('кольцевой буфер 500', () => {
		startK4Log('abcd')
		for (let i = 0; i < 700; i++) {
			k4log('e', i)
		}
		expect(_k4buf()).toHaveLength(500)
		expect(_k4buf().at(-1).d).toBe(699)
	})

	it('tap обрезает метку до 60', () => {
		startK4Log('abcd')
		const b = document.createElement('button')
		b.setAttribute('aria-label', 'x'.repeat(200))
		document.body.appendChild(b)
		b.click()
		const tap = _k4buf().find((e) => e.k === 'tap')
		expect(tap.d.l).toHaveLength(60)
	})

	it('stop отправляет и выключает', () => {
		startK4Log('abcd')
		stopK4Log()
		expect(axios.post).toHaveBeenCalledTimes(1)
		k4log('a')
		expect(_k4buf()).toHaveLength(0)
	})

	it('делит пачку на части меньше лимита сервера', () => {
		const ev = Array.from({ length: 300 }, (_, i) => ({ t: i, k: 'e', d: 'я'.repeat(300) })) // кириллица: 6 байт на символ в json_encode
		const parts = _k4split(ev)
		expect(parts.length).toBeGreaterThan(1)
		expect(parts.flat()).toHaveLength(300)
		parts.forEach((p) => expect(JSON.stringify({ s: 'x', ev: p }).replace(/[^ -~]/g, '\\u0000').length).toBeLessThan(96 * 1024))
	})

	it('отклонённая часть (413) даёт cl_batch_lost с n, bytes, code', async () => {
		vi.useFakeTimers()
		startK4Log('abcd')
		_k4buf().length = 0
		axios.post.mockImplementationOnce(() => Promise.reject({ response: { status: 413 } }))
		k4log('a', 1)
		k4log('b', 2)
		await vi.advanceTimersByTimeAsync(4000)
		vi.useRealTimers()
		const lost = _k4buf().find((e) => e.k === 'cl_batch_lost')
		expect(lost.d.n).toBe(2)
		expect(lost.d.code).toBe(413)
		expect(lost.d.bytes).toBeGreaterThan(0)
	})

	it('обрыв сети возвращает события в очередь, а не cl_batch_lost', async () => {
		vi.useFakeTimers()
		startK4Log('abcd')
		_k4buf().length = 0
		axios.post.mockImplementationOnce(() => Promise.reject(new Error('net')))
		k4log('a', 1)
		await vi.advanceTimersByTimeAsync(4000)
		vi.useRealTimers()
		expect(_k4buf().map((e) => e.k)).toEqual(['a'])
	})

	it('отправляет все 301 событие последовательными запросами по 300', async () => {
		vi.useFakeTimers()
		startK4Log('abcd')
		_k4buf().length = 0
		for (let i = 0; i < 301; i++) {
			k4log('e', i)
		}

		await vi.advanceTimersByTimeAsync(4000)
		expect(axios.post.mock.calls[0][1].ev.map(({ d }) => d)).toEqual(Array.from({ length: 300 }, (_, i) => i))
		expect(_k4buf().map(({ d }) => d)).toEqual([300])

		await vi.advanceTimersByTimeAsync(4000)
		expect(axios.post.mock.calls[1][1].ev.map(({ d }) => d)).toEqual([300])
		expect(_k4buf()).toHaveLength(0)
		vi.useRealTimers()
	})

	it('закрытие отправляет 500 событий и stop последним, не смешивая комнаты', async () => {
		const rejectPosts = []
		axios.post.mockImplementation(() => new Promise((resolve, reject) => rejectPosts.push(reject)))
		startK4Log('abcd')
		_k4buf().length = 0
		for (let i = 0; i < 500; i++) {
			k4log('e', i)
		}

		stopK4Log()

		expect(axios.post).toHaveBeenCalledTimes(2)
		expect(axios.post.mock.calls[0][1].ev.map(({ d }) => d)).toEqual(Array.from({ length: 300 }, (_, i) => i))
		expect(axios.post.mock.calls[1][1].ev).toHaveLength(201)
		expect(axios.post.mock.calls[1][1].ev.slice(0, -1).map(({ d }) => d)).toEqual(Array.from({ length: 200 }, (_, i) => i + 300))
		expect(axios.post.mock.calls[1][1].ev.at(-1).k).toBe('stop')
		expect(_k4buf()).toHaveLength(0)

		startK4Log('efgh')
		rejectPosts.forEach((reject) => reject(new Error('net')))
		await Promise.resolve()
		expect(_k4buf().map(({ k }) => k)).toEqual(['start'])
	})

	it('повтор после обрыва не теряет порядок 500 событий', async () => {
		vi.useFakeTimers()
		startK4Log('abcd')
		_k4buf().length = 0
		for (let i = 0; i < 500; i++) {
			k4log('e', i)
		}
		axios.post.mockImplementationOnce(() => Promise.reject(new Error('net')))

		await vi.advanceTimersByTimeAsync(4000)
		expect(_k4buf().map(({ d }) => d)).toEqual(Array.from({ length: 500 }, (_, i) => i))
		await vi.advanceTimersByTimeAsync(4000)
		await vi.advanceTimersByTimeAsync(4000)

		expect(axios.post.mock.calls[1][1].ev.map(({ d }) => d)).toEqual(Array.from({ length: 300 }, (_, i) => i))
		expect(axios.post.mock.calls[2][1].ev.map(({ d }) => d)).toEqual(Array.from({ length: 200 }, (_, i) => i + 300))
		expect(_k4buf()).toHaveLength(0)
		vi.useRealTimers()
	})
})
