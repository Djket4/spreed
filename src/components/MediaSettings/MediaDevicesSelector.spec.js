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
	test('compact mode exposes only the labeled native picker and keeps full camera names', async () => {
		const wrapper = setup({ compact: true })
		expect(wrapper.classes()).toContain('k7-compact-picker')
		expect(wrapper.findComponent({ name: 'NcSelect' }).exists()).toBe(false)
		expect(wrapper.find('.media-devices-selector__icon').exists()).toBe(false)
		expect(wrapper.find('select').attributes('aria-label')).toBe('Камера')
		expect(wrapper.text()).toContain('Камера')
		expect(wrapper.text()).toContain('Передняя')
		expect(wrapper.findAll('option').map((option) => option.text())).toEqual([
			'Передняя сверхширокоугольная камера',
			'Камера с задним телеобъективом',
			'None',
		])
		await wrapper.find('select').setValue('rear')
		expect(wrapper.emitted('update:deviceId')).toEqual([['rear']])
	})

	test.each([['audioinput', 'default'], ['audiooutput', '']])('shows the system route for %s without claiming a particular device', async (kind, deviceId) => {
		const devices = [{ kind, deviceId, label: 'По умолчанию' }, { kind, deviceId: 'earbuds', label: 'AirPods' }]
		const wrapper = setup({ kind, devices, deviceId, compact: true })
		expect(wrapper.get('.k7-compact-picker__value').text()).toBe('Авто')
		expect(wrapper.get('select').element.selectedOptions[0].text).toBe('По умолчанию')
		await wrapper.setProps({ deviceId: 'earbuds' })
		await wrapper.get('select').setValue(deviceId)
		expect(wrapper.emitted('update:deviceId')).toEqual([[deviceId]])
	})

	test('compact muted microphone and camera remain selectable and use null for disabled', async () => {
		const mic = setup({ kind: 'audioinput', devices: [{ kind: 'audioinput', deviceId: 'mic', label: 'Microphone - iPhone' }], deviceId: 'mic', compact: true, muted: true })
		expect(mic.text()).toContain('Выключен')
		expect(mic.get('select').element.disabled).toBe(false)
		const cameraPicker = setup({ compact: true, muted: true })
		expect(cameraPicker.text()).toContain('Выключена')
		expect(cameraPicker.get('select').element.selectedIndex).toBe(2)
		await cameraPicker.get('select').setValue('front')
		expect(cameraPicker.emitted('update:deviceId')).toEqual([['front']])
	})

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
