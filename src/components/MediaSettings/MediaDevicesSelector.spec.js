/**
 * SPDX-FileCopyrightText: 2026 KET4TEC contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { mount } from '@vue/test-utils'
import { describe, expect, test } from 'vitest'
import MediaDevicesSelector from './MediaDevicesSelector.vue'

const camera = (deviceId, label) => ({ kind: 'videoinput', deviceId, label })
const front = camera('front', 'Передняя сверхширокоугольная камера')
const rear = camera('rear', 'Камера с задним телеобъективом')
function setup(props = {}) {
	return mount(MediaDevicesSelector, {
		props: { kind: 'videoinput', devices: [front, rear], deviceId: front.deviceId, ...props },
		global: { stubs: { NcSelect: true } },
	})
}

describe('Mobile device picker', () => {
	test('uses a native select without a second dialog and keeps the selected id across refreshes', async () => {
		const wrapper = setup()
		const select = wrapper.get('select')
		expect(select.element.value).toBe('front')
		await select.trigger('focus')
		expect(wrapper.emitted('refresh')).toHaveLength(1)
		expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
		await wrapper.setProps({ devices: [rear, front] })
		expect(select.element.value).toBe('front')
		await select.trigger('blur')
		expect(wrapper.emitted('update:deviceId')).toBeUndefined()
		await select.setValue('rear')
		expect(wrapper.emitted('update:deviceId')).toEqual([['rear']])
	})

	test('sends null when the user chooses no camera', async () => {
		const wrapper = setup()
		const select = wrapper.get('select')
		select.element.selectedIndex = 2
		await select.trigger('change')
		expect(wrapper.emitted('update:deviceId')).toEqual([[null]])
	})

	test('disables the selector until devices are available', () => {
		expect(setup({ devices: [] }).get('select').element.disabled).toBe(true)
	})
})
