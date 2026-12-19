<!--
  - SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
  - SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<section
		ref="sheet"
		class="k7-expression-sheet"
		:class="{ 'is-expanded': expanded }"
		:style="sheetStyle"
		role="dialog"
		aria-label="Реакции, GIF и стикеры"
		@keydown.esc.stop.prevent="emit('close')">
		<div
			class="k7-expression-pull"
			aria-hidden="true"
			@pointerdown="startDrag"
			@pointermove="moveDrag"
			@pointerup="endDrag"
			@pointercancel="cancelDrag">
			<i />
		</div>
		<div class="k7-expression-options">
			<button
				class="k7-expression-expand"
				type="button"
				:aria-expanded="expanded"
				:aria-label="expanded ? 'Свернуть' : 'На весь экран'"
				@click="settle(!expanded)">
				<svg
					viewBox="0 0 24 24"
					width="24"
					height="24"
					aria-hidden="true"><path
						d="m6 9 6 6 6-6"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round" /></svg>
			</button>
			<div class="k7-expression-tabs" role="tablist" aria-label="Выбор реакции">
				<button
					v-for="item in tabs"
					:key="item.id"
					type="button"
					role="tab"
					:aria-selected="tab === item.id"
					@click="tab = item.id">
					{{ item.label }}
				</button>
			</div>
			<button
				class="k7-expression-close"
				type="button"
				aria-label="Закрыть панель"
				@click="emit('close')">
				<svg
					viewBox="0 0 24 24"
					width="24"
					height="24"
					aria-hidden="true"><path
						d="M6 6l12 12M18 6 6 18"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round" /></svg>
			</button>
		</div>
		<template v-if="tab === 'r'">
			<div class="k7-expression-reactions">
				<button
					v-for="(emoji, index) in reactions"
					:key="index"
					class="k7-expression-reaction"
					type="button"
					:aria-label="'Реакция ' + emoji"
					@click="chooseReaction(emoji)">
					{{ emoji }}
				</button>
			</div>
			<button
				class="k7-expression-hand"
				:class="{ on: handRaised }"
				type="button"
				@click="chooseHand">
				✋ {{ handRaised ? 'Опустить руку' : 'Поднять руку' }}
			</button>
		</template>
		<div v-else class="k7-expression-content">
			<StickerSheet :phoneTab="tab" :expanded="expanded" @choose="emit('close')" />
		</div>
	</section>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import StickerSheet from './StickerSheet.vue'

defineProps<{ reactions: string[], handRaised: boolean }>()
const emit = defineEmits<{ close: [], reaction: [emoji: string], hand: [], resize: [height: number] }>()
const tabs = [{ id: 'g', label: 'GIF' }, { id: 's', label: 'Стикеры' }, { id: 'r', label: 'Реакции' }] as const
const tab = ref<'g' | 's' | 'r'>('g')
const sheet = ref<HTMLElement | null>(null)
const expanded = ref(true)
const offset = ref(0)
const compactHeight = ref(0)
const toastHeight = ref(0)
let toastObserver: ResizeObserver | undefined
const distance = ref(0)
const bottomOffset = 80
let animation = 0
let drag: { pointer: number, start: number, last: number, time: number, from: number, velocity: number } | null = null

const sheetStyle = computed(() => {
	const d = distance.value
	const progress = 1 - Math.max(0, Math.min(1, offset.value / (d || 1)))
	return {
		transform: `translate3d(-50%, ${offset.value}px, 0)`,
		'--k7-expression-toast-space': expanded.value && toastHeight.value ? `${toastHeight.value + 8}px` : '0px',
		width: `calc((100% - 32px) + 32px * ${progress})`,
		height: `${compactHeight.value + d - offset.value + bottomOffset * progress}px`,
		borderRadius: `${26 - progress * 6}px ${26 - progress * 6}px ${26 * (1 - progress)}px ${26 * (1 - progress)}px`,
	}
})
/** Reserve the compact panel height under the videos, also while expanding. */
function measure() {
	const el = sheet.value
	if (!el) {
		return
	}
	cancelAnimationFrame(animation)
	const viewport = window.innerHeight
	const h = Math.min(332, Math.max(244, viewport * 0.39))
	const top = parseFloat(getComputedStyle(el).top) || 5
	compactHeight.value = h
	distance.value = Math.max(0, viewport - bottomOffset - h - top)
	emit('resize', h)
	if (!drag) {
		offset.value = expanded.value ? 0 : distance.value
	}
}
/**
 * Settle with a critically damped spring, using elapsed time even on a busy GPU.
 *
 * @param next Expand to the full viewport.
 * @param velocity Release speed in pixels per second.
 */
function settle(next: boolean, velocity = 0) {
	cancelAnimationFrame(animation)
	expanded.value = next
	const goal = next ? 0 : distance.value
	if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
		offset.value = goal
		return
	}
	let previous = performance.now()
	let v = velocity
	const tick = (now: number) => {
		const dt = Math.max(0.001, (now - previous) / 1000)
		previous = now
		let x = offset.value - goal
		const k = 25, a = v + k * x, decay = Math.exp(-k * dt)
		v = (v - k * a * dt) * decay
		x = (x + a * dt) * decay
		if (Math.abs(x) < 0.4 && Math.abs(v) < 10) {
			offset.value = goal
			return
		}
		offset.value = goal + x
		animation = requestAnimationFrame(tick)
	}
	animation = requestAnimationFrame(tick)
}
/** @param e input event */
function startDrag(e: PointerEvent) {
	if (!e.isPrimary || e.button !== 0) {
		return
	}
	cancelAnimationFrame(animation)
	;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
	drag = { pointer: e.pointerId, start: e.clientY, last: e.clientY, time: performance.now(), from: offset.value, velocity: 0 }
}
/** @param e input event */
function moveDrag(e: PointerEvent) {
	if (!drag || drag.pointer !== e.pointerId) {
		return
	}
	const now = performance.now(), dy = e.clientY - drag.last
	drag.velocity = dy / Math.max(4, now - drag.time) * 1000
	drag.time = now
	drag.last = e.clientY
	const pos = drag.from + e.clientY - drag.start, d = distance.value
	offset.value = pos < 0 ? pos * 0.12 : pos > d ? d + (pos - d) * 0.18 : pos
}
/** @param e input event */
function endDrag(e: PointerEvent) {
	if (!drag || drag.pointer !== e.pointerId) {
		return
	}
	const dy = e.clientY - drag.start, v = performance.now() - drag.time < 90 ? drag.velocity : 0
	drag = null
	if (!expanded.value && dy > 95) {
		emit('close')
		return
	}
	let next = offset.value < distance.value / 2
	if (Math.abs(dy) < 5) {
		next = !expanded.value
	} else if (Math.abs(v) > 420) {
		next = v < 0
	} else if (Math.abs(dy) > distance.value * 0.32) {
		next = dy < 0
	}
	settle(next, Math.min(3200, Math.max(-3200, v)))
}

/**
 *
 */
function cancelDrag() {
	if (drag) {
		drag = null
		settle(expanded.value)
	}
}
/** @param emoji supported call reaction */
function chooseReaction(emoji: string) {
	emit('reaction', emoji)
	emit('close')
}

/**
 *
 */
function chooseHand() {
	emit('hand')
	emit('close')
}
/** @param e input event */
function onKeydown(e: KeyboardEvent) {
	if (e.key === 'Escape' && !e.defaultPrevented) {
		e.preventDefault()
		e.stopPropagation()
		emit('close')
	}
}
onMounted(async () => {
	await nextTick()
	const stack = document.getElementById('k7-toasts')
	if (stack) {
		toastObserver = new ResizeObserver(() => {
			toastHeight.value = stack.getBoundingClientRect().height
		})
		toastObserver.observe(stack)
		toastHeight.value = stack.getBoundingClientRect().height
	}
	measure()
	window.addEventListener('resize', measure)
	window.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
	toastObserver?.disconnect()
	cancelAnimationFrame(animation)
	window.removeEventListener('resize', measure)
	window.removeEventListener('keydown', onKeydown)
})
</script>

<style scoped>
.k7-expression-sheet { position: fixed; z-index: 10000; left: 50%; --k7-expression-top: max(5px, env(safe-area-inset-top), var(--k7-vv-top, 0px)); top: var(--k7-expression-top); box-sizing: border-box; display: flex; flex-direction: column; gap: 8px; overflow: hidden; padding: 23px 12px 12px; background: var(--k7-bg2, #fff); color: var(--k7-fg, #222); border: 1px solid var(--k7-line2, #ffffff3b); box-shadow: 0 8px 32px #30203314; will-change: transform, width, height; font-family: var(--k7-font, sans-serif); }
/* WebKit can update the safe area after the initial measurement without a window resize. */
.k7-expression-sheet.is-expanded { max-height: calc(var(--k7-vv-height, 100dvh) + var(--k7-vv-top, 0px) - var(--k7-expression-top)); padding-bottom: max(12px, env(safe-area-inset-bottom)); box-shadow: 0 -6px 45px #37204825; }
.k7-expression-pull { position: absolute; top: 0; left: 19%; width: 62%; height: 26px; z-index: 2; touch-action: none; cursor: ns-resize; user-select: none; }
.k7-expression-pull i { display: block; width: 46px; height: 5px; border-radius: 6px; background: currentColor; opacity: .37; margin: 9px auto; pointer-events: none; }
.k7-expression-options { flex: none; margin-bottom: var(--k7-expression-toast-space, 0px); display: flex; align-items: center; gap: 4px; min-width: 0; }
.k7-expression-sheet button { margin: 0; font: inherit; border: 0; cursor: pointer; color: inherit; }
.k7-expression-expand, .k7-expression-close { display: grid; place-items: center; width: 44px; height: 44px; flex: none; padding: 0; border-radius: 50%; background: transparent; opacity: .7; touch-action: manipulation; }
.k7-expression-expand svg { transform: rotate(180deg); }
.is-expanded .k7-expression-expand svg { transform: none; }
.k7-expression-tabs { display: flex; align-items: center; gap: 4px; flex: 1; min-width: 0; padding: 3px; border-radius: 24px; background: var(--k7-bg3, #f3f1f3); }
.k7-expression-tabs button { flex: 1; min-width: 0; min-height: 40px; padding: 0 3px; border-radius: 22px; background: transparent; font-size: 14px; font-weight: 600; white-space: nowrap; letter-spacing: -.3px; }
.k7-expression-tabs button[aria-selected='true'] { color: #fff; background: var(--k7-grad, #7451a0); }
.k7-expression-content { flex: 1; min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
.k7-expression-reactions { flex: 1; min-height: 0; display: grid; grid-template-columns: repeat(4, 1fr); grid-auto-rows: minmax(44px, 1fr); gap: 7px; overflow: auto; overscroll-behavior: contain; }
.k7-expression-reaction { min-height: 0; padding: 0; border-radius: 16px; background: var(--k7-bg3, #f3f1f3); font-size: 30px !important; }
.k7-expression-hand { flex: none; min-height: 40px; padding-top: 6px; border-top: 1px solid var(--k7-line2, #ddd) !important; background: transparent; font-weight: 600 !important; }
.k7-expression-hand.on { color: var(--k7-acc, #7451a0); }
.is-expanded .k7-expression-reactions { grid-template-columns: repeat(3, 1fr); grid-auto-rows: max(44px, min(12vh, 94px)); align-content: safe center; gap: 12px; }
.is-expanded .k7-expression-reaction { height: max(44px, min(12vh, 94px)); border-radius: 26px; font-size: 40px !important; }
@media (max-width: 375px) { .k7-expression-tabs { gap: 1px; } .k7-expression-tabs button { font-size: 12px; } }
@media (max-width: 335px) { .k7-expression-tabs button { font-size: 11.5px; } }
@media (min-height: 681px) and (max-height: 740px) { .k7-expression-sheet:not(.is-expanded) .k7-expression-reactions { grid-template-columns: repeat(6, 1fr); gap: 4px; } }
@media (max-height: 680px) { .k7-expression-sheet { padding-left: 8px; padding-right: 8px; gap: 6px; } .k7-expression-reactions { grid-template-columns: repeat(6, 1fr); gap: 4px; } .k7-expression-reaction { font-size: 24px !important; } .is-expanded .k7-expression-reactions { grid-template-columns: repeat(3, 1fr); } }
</style>
