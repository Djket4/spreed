/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, test, vi } from 'vitest'
import TopBarMenu from './TopBarMenu.vue'

vi.mock('../../composables/useIsInCall.js', () => ({ useIsInCall: () => true }))

function mountMenu(width) {
	vi.stubGlobal('matchMedia', (media) => ({
		media,
		matches: width <= 500,
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
	}))
	return mount(TopBarMenu, {
		props: { token: 'token' },
		global: {
			mocks: {
				$store: {
					getters: {
						conversation: () => ({ type: 1 }),
						dummyConversation: {},
					},
				},
			},
			stubs: {
				NcActions: { template: '<div><slot /></div>' },
				NcActionButton: { template: '<button><slot /></button>' },
				NcActionLink: { template: '<a><slot /></a>' },
				NcActionSeparator: true,
				NcIconSvgWrapper: true,
				NcLoadingIcon: true,
			},
		},
	})
}

describe('TopBarMenu device action', () => {
	afterEach(() => vi.unstubAllGlobals())

	test('hides device check on phones and hides empty menu for guests', () => {
		const wrapper = mountMenu(390)
		expect(wrapper.text()).not.toContain('Check devices')
		expect(wrapper.find('div').exists()).toBe(false)
		wrapper.unmount()
	})

	test('keeps device check above 500px', () => {
		const wrapper = mountMenu(501)
		expect(wrapper.text()).toContain('Check devices')
		wrapper.unmount()
	})
})
