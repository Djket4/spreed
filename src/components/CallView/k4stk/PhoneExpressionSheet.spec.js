/**
 * SPDX-FileCopyrightText: 2026 KET4TEC contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { nextTick } from 'vue'
import PhoneExpressionSheet from './PhoneExpressionSheet.vue'

describe('phone expression sheet', () => {
	let wrapper
	afterEach(() => {
		wrapper.unmount()
		vi.unstubAllGlobals()
	})

	function open() {
		vi.stubGlobal('matchMedia', () => ({ matches: true }))
		wrapper = mount(PhoneExpressionSheet, {
			props: { reactions: ['👍'], handRaised: false },
			global: { stubs: { StickerSheet: true } },
		})
	}

	test('opens full-screen on GIF and keeps the selected tab while resizing', async () => {
		open()
		await nextTick()
		const tabs = wrapper.findAll('[role=tab]')
		expect(tabs[0].text()).toBe('GIF')
		expect(tabs[0].attributes('aria-selected')).toBe('true')
		expect(wrapper.emitted('resize')[0][0]).toBeGreaterThan(0)
		await tabs[1].trigger('click')
		const expand = wrapper.get('.k7-expression-expand')
		expect(expand.attributes('aria-expanded')).toBe('true')
		await expand.trigger('click')
		expect(expand.attributes('aria-expanded')).toBe('false')
		await expand.trigger('click')
		expect(expand.attributes('aria-expanded')).toBe('true')
		expect(tabs[1].attributes('aria-selected')).toBe('true')
	})

	test('reserves notice space only while expanded and updates when notices change', async () => {
		const stack = document.createElement('div')
		stack.id = 'k7-toasts'
		document.body.append(stack)
		let height = 60
		stack.getBoundingClientRect = () => ({ height })
		let update
		vi.stubGlobal('ResizeObserver', class {
			constructor(callback) { update = callback }
			observe() {}
			disconnect() {}
		})
		try {
			open()
			await nextTick()
			await nextTick()
			expect(wrapper.element.style.getPropertyValue('--k7-expression-toast-space')).toBe('68px')
			await wrapper.get('.k7-expression-expand').trigger('click')
			expect(wrapper.element.style.getPropertyValue('--k7-expression-toast-space')).toBe('0px')
			height = 100
			update()
			await wrapper.get('.k7-expression-expand').trigger('click')
			expect(wrapper.element.style.getPropertyValue('--k7-expression-toast-space')).toBe('108px')
		} finally {
			stack.remove()
		}
	})

	test('uses supported reactions and allows lowering a raised hand', async () => {
		open()
		await wrapper.findAll('[role=tab]')[2].trigger('click')
		await wrapper.get('.k7-expression-reaction').trigger('click')
		expect(wrapper.emitted('reaction')).toEqual([['👍']])
		expect(wrapper.emitted('close')).toHaveLength(1)
		await wrapper.setProps({ handRaised: true })
		const hand = wrapper.get('.k7-expression-hand')
		expect(hand.text()).toContain('Опустить руку')
		await hand.trigger('click')
		expect(wrapper.emitted('hand')).toHaveLength(1)
		expect(wrapper.emitted('close')).toHaveLength(2)
	})
})
