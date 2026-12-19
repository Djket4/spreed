/**
 * SPDX-FileCopyrightText: 2026 KET4TEC contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
/**
 * Whether a click should dismiss the phone expression sheet.
 *
 * @param target
 */
export function isOutsideExpressionSheet(target: EventTarget | null): boolean {
	return target instanceof Element && !target.closest('.k7-expression-sheet, .k7-expression-trigger, #k7-toasts, .toastify.dialogs')
}
