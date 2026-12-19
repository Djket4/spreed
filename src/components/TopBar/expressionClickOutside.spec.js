/**
 * SPDX-FileCopyrightText: 2026 KET4TEC contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { describe, expect, test } from 'vitest'
import { isOutsideExpressionSheet } from './expressionClickOutside.ts'

describe('expression sheet outside clicks', () => {
	test.each(['k7-expression-sheet', 'k7-expression-trigger', 'k7-toasts', 'toastify dialogs'])('keeps the sheet open when interacting with %s', (name) => {
		const parent = document.createElement('div')
		if (name === 'k7-toasts') {
			parent.id = name
		} else {
			parent.className = name
		}
		const button = document.createElement('button')
		parent.append(button)
		expect(isOutsideExpressionSheet(button)).toBe(false)
	})
	test('still dismisses on an ordinary outside click', () => {
		expect(isOutsideExpressionSheet(document.createElement('button'))).toBe(true)
	})
})
