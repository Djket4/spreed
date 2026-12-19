<!--
  - ket4tec: k4stk. «Гифки и стикеры»: вкладки, поиск по эмодзи и словам, паки, «Сколько показывать».
  - С 11.11 — содержимое вкладки боковой панели звонка (RightSidebar), не модалка.
-->

<template>
	<!-- ket4tec (владелец 11.11): гифки и стикеры — вкладка боковой панели рядом с «Участниками», камеры не перекрывает -->
	<section class="k4stk-sheet" :class="{ 'k4stk-phone': phoneTab }" aria-label="Гифки и стикеры">
		<header v-if="!phoneTab" class="k4stk-head">
			<div class="k4stk-tabs" role="tablist">
				<button
					v-for="t in TABS"
					:key="t.k"
					type="button"
					role="tab"
					:aria-selected="tab === t.k"
					:class="{ on: tab === t.k }"
					@click="setTab(t.k)">
					{{ t.name }}
				</button>
			</div>
			<button
				v-if="state.mine"
				type="button"
				class="k4stk-clear"
				title="Убрать мою гифку или стикер с плитки"
				@click="clear()">
				Убрать
			</button>
		</header>

		<label v-if="!phoneTab || expanded" class="k4stk-search">
			<svg
				viewBox="0 0 24 24"
				width="18"
				height="18"
				aria-hidden="true"><circle
					cx="11"
					cy="11"
					r="6.5"
					stroke="currentColor"
					stroke-width="2"
					fill="none" /><path
						d="M16 16l4.5 4.5"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round" /></svg>
			<input
				v-model.trim="q"
				type="search"
				placeholder="Эмодзи или слово"
				autocomplete="off"
				enterkeyhint="search"
				@keydown.enter.prevent="$event.target.blur()">
		</label>

		<div v-if="!phoneTab" class="k4stk-chips">
			<button
				v-for="c in chips"
				:key="c"
				type="button"
				:class="{ on: q && nz(q) === nz(c) }"
				@click="q = q && nz(q) === nz(c) ? '' : c">
				{{ c }}
			</button>
		</div>

		<div v-if="tab === 's' && (!phoneTab || expanded)" class="k4stk-packs">
			<button
				v-for="p in PACKS"
				:key="p.id"
				type="button"
				:data-pack="p.id"
				:class="{ on: !q && pack === p.id }"
				@click="pack = p.id; q = ''">
				<img :src="ITEMS[p.s[0][0]].th" alt="">
				{{ p.name }}
			</button>
		</div>

		<div ref="scroller" class="k4stk-body">
			<template v-if="tab === 'g'">
				<div v-if="cols[0].length" class="k4stk-masonry">
					<div v-for="(col, i) in cols" :key="i">
						<button
							v-for="g in col"
							:key="g.id"
							type="button"
							class="k4stk-item k4stk-gif"
							:class="{ on: state.mine?.id === g.id }"
							data-k="g"
							:data-id="g.id"
							:style="{ aspectRatio: g.w + '/' + g.h }"
							:aria-label="g.tx"
							@click="choose('g', g.id)">
							<img :src="g.pos" loading="lazy" alt="">
							<video
								v-k4vis
								muted
								loop
								playsinline
								preload="none"
								:data-src="g.src"
								@playing="$event.target.classList.add('pl')" />
						</button>
					</div>
				</div>
				<p v-else class="k4stk-empty">
					Ничего не нашлось.<br>Попробуй 😂 или «ура»
				</p>
			</template>
			<template v-else>
				<template v-for="s in sections" :key="s.id">
					<div v-if="q" class="k4stk-cap">
						{{ s.name }} · {{ s.items.length }}
					</div>
					<div class="k4stk-grid">
						<button
							v-for="k in s.items"
							:key="k.id"
							type="button"
							class="k4stk-item k4stk-cell"
							:class="{ on: state.mine?.id === k.id }"
							data-k="s"
							:data-id="k.id"
							:aria-label="'Стикер ' + k.tx"
							@click="choose('s', k.id)">
							<img :src="k.th" loading="lazy" alt="">
						</button>
					</div>
				</template>
				<p v-if="!sections.length" class="k4stk-empty">
					Такого стикера нет.<br>Попробуй 😡 или «класс»
				</p>
			</template>
		</div>

		<!-- div, не footer: у гостя ядро (#body-public footer) делает footer плавающим на всю ширину окна (NAS_CLOUD#149) -->
		<div class="k4stk-foot">
			<!-- п.20: «Держать» без контекста непонятно -->
			<div v-if="phoneTab" class="k4stk-duration">
				<span>На моей плитке</span>
				<button
					v-if="state.mine"
					type="button"
					class="k4stk-clear"
					@click="clear()">
					Убрать
				</button>
			</div>
			<span v-else class="k4stk-cap">Сколько показывать на плитке</span>
			<div class="k4stk-ttl">
				<button
					v-for="t in TTL"
					:key="t.s"
					type="button"
					:data-ttl="t.s"
					:aria-pressed="duration === t.s"
					:class="{ on: duration === t.s }"
					@click="setTtl(t.s)">
					{{ t.name }}
				</button>
			</div>
		</div>
	</section>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useSidebarStore } from '../../../stores/sidebar.ts'
import { CHIPS_GIF, CHIPS_STK, GIFS, hit, ITEMS, PACKS } from './catalog.js'
import { clear, pick, setTtl, state } from './useStickers.js'

const props = defineProps({
	phoneTab: { type: String, default: '' },
	expanded: Boolean,
})
const emit = defineEmits(['choose'])
const duration = computed(() => props.phoneTab ? state.phoneTtl : state.ttl)
const sidebarStore = useSidebarStore()

const TABS = [{ k: 'g', name: 'Гифки' }, { k: 's', name: 'Стикеры' }]
const TTL = [{ s: 3, name: '3 с' }, { s: 5, name: '5 с' }, { s: 10, name: '10 с' }, { s: 0, name: 'До отмены' }]
const nz = (x) => x.replace(/️/g, '').toLowerCase()

const tab = ref(props.phoneTab || 'g')
const scroller = ref(null)
const q = ref('')
const pack = ref(PACKS[0].id)
const chips = computed(() => (tab.value === 'g' ? CHIPS_GIF : CHIPS_STK))

/**
 * @param {string} k вкладка
 */
function setTab(k) {
	tab.value = k
	q.value = ''
}

watch(() => props.phoneTab, setTab)
watch(() => props.expanded, (expanded) => {
	if (!expanded) {
		q.value = ''
	}
})
watch([tab, q, pack], () => {
	if (scroller.value) {
		scroller.value.scrollTop = 0
	}
})

// Гифки: две колонки по реальным пропорциям (кладём в самую низкую)
const cols = computed(() => {
	const items = GIFS.map(([id]) => ITEMS[id]).filter((g) => hit(q.value, g.tx))
	if (props.phoneTab) {
		return [items]
	}
	const c = [[], []]
	const h = [0, 0]
	items.forEach((g) => {
		const i = h[0] <= h[1] ? 0 : 1
		c[i].push(g)
		h[i] += g.h / g.w
	})
	return c
})
// Стикеры: без запроса — выбранный пак, с запросом — совпадения по всем
const sections = computed(() => PACKS
	.filter((p) => q.value || p.id === pack.value)
	.map((p) => ({ id: p.id, name: p.name, items: p.s.map(([id]) => ITEMS[id]).filter((k) => hit(q.value, k.tx + ' ' + p.name)) }))
	.filter((s) => s.items.length))

/**
 * Выбор (повторный тап = убрать). На телефоне панель во весь экран — закрываем, чтобы было видно плитку.
 *
 * @param {string} k 'g' | 's'
 * @param {string} id id из каталога
 */
function choose(k, id) {
	pick(k, id, !!props.phoneTab)
	if (props.phoneTab) {
		emit('choose')
	} else if (window.matchMedia('(max-width: 512px)').matches) {
		sidebarStore.hideSidebar()
	}
}

// Keep only one row of active decoders on phones, even with the whole catalogue open.
const visible = new Set()
let io = null
let refreshTimer

/**
 * @param {HTMLVideoElement} video preview leaving the active set
 */
function stopPreview(video) {
	if (video.hasAttribute('src')) {
		video.pause()
		if (props.phoneTab) {
			video.classList.remove('pl')
			video.removeAttribute('src')
			video.load()
		}
	}
}

/** Defer starting previews during a swipe or a quick switch to reactions. */
function playVisible() {
	let remaining = props.phoneTab ? 4 : Infinity
	for (const video of visible) {
		if (remaining-- > 0) {
			video.getAttribute('src') || (video.src = video.dataset.src)
			if (video.paused) {
				video.play().catch(() => {})
			}
		} else {
			stopPreview(video)
		}
	}
}

/** Observe catalogue items independently of the call videos. */
function getIo() {
	return io || (io = new IntersectionObserver((entries) => {
		for (const { target, isIntersecting, intersectionRatio } of entries) {
			if (isIntersecting && (!props.phoneTab || intersectionRatio >= 0.4)) {
				visible.add(target)
			} else {
				visible.delete(target)
				stopPreview(target)
			}
		}
		clearTimeout(refreshTimer)
		refreshTimer = setTimeout(playVisible, props.phoneTab ? 120 : 0)
	}, props.phoneTab ? { threshold: 0.4 } : { rootMargin: '120px 0px' }))
}
onBeforeUnmount(() => {
	clearTimeout(refreshTimer)
	io?.disconnect()
})
const vVisible = {
	mounted: (el) => getIo().observe(el),
	beforeUnmount(el) {
		io?.unobserve(el)
		visible.delete(el)
		stopPreview(el)
	},
}
const vK4vis = vVisible
</script>

<style lang="scss">
.k4stk-sheet {
	--k4s-pill: var(--k7-pill, #ffffff1f);
	box-sizing: border-box;
	// вкладка боковой панели: на всю её высоту, прокручивается только сетка
	height: 100%;
	display: flex;
	flex-direction: column;
	padding: 4px 4px 10px;
	color: var(--k7-fg, #f3eee9);
	font-family: var(--k7-font, 'Medeo Sans', system-ui, sans-serif);
	overflow: hidden;

	button {
		font: inherit;
		color: inherit;
		border: 0;
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}
	.k4stk-head {
		display: flex;
		gap: 8px;
		align-items: center;
		flex: none;
		margin-bottom: 8px;
	}
	.k4stk-tabs, .k4stk-ttl {
		display: flex;
		flex: 1;
		min-width: 0;
		height: 44px;
		padding: 3px;
		border-radius: 999px;
		background: var(--k4s-pill);
		button {
			flex: 1;
			padding: 0 10px;
			border-radius: 999px;
			background: none;
			font-size: 14px;
			font-weight: 600;
			color: var(--k7-fg2, #bdb3ad);
			white-space: nowrap;
			transition: color .2s, background .2s;
			&.on {
				background: var(--k7-grad, linear-gradient(135deg, #5b2a86, #a86bff));
				color: #fff;
			}
		}
	}
	.k4stk-clear {
		flex: none;
		height: 44px;
		padding: 0 18px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--k7-dng, #e5453d) 22%, transparent);
		font-size: 15px;
		font-weight: 600;
	}
	.k4stk-search {
		display: flex;
		flex: none;
		align-items: center;
		gap: 8px;
		height: 56px;
		margin-bottom: 8px;
		padding: 0 18px;
		border-radius: 999px;
		// п.19: поле поиска видно на фоне шторки
		background: var(--k7-bg, #1a1718);
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--k7-fg, #f3eee9) 22%, transparent);
		color: var(--k7-fg2, #bdb3ad);
		&:focus-within { box-shadow: inset 0 0 0 2px var(--k7-acc, #a86bff); }
		input {
			flex: 1;
			min-width: 0;
			height: 40px;
			margin: 0;
			padding: 0;
			border: 0;
			outline: none;
			background: none;
			box-shadow: none;
			color: var(--k7-fg, #f3eee9);
			font: inherit;
			font-size: 16px;
		}
	}
	.k4stk-chips, .k4stk-packs {
		display: flex;
		flex: none;
		gap: 6px;
		padding-bottom: 8px;
		overflow-x: auto;
		scrollbar-width: none;
		&::-webkit-scrollbar { display: none; }
		button {
			flex: none;
			display: flex;
			align-items: center;
			gap: 8px;
			height: 40px;
			min-width: 44px;
			justify-content: center;
			padding: 0 12px;
			border-radius: 999px;
			background: var(--k4s-pill);
			font-size: 19px;
			&.on { background: color-mix(in srgb, var(--k7-acc, #a86bff) 30%, transparent); }
		}
	}
	.k4stk-packs button {
		height: 44px;
		padding: 0 14px 0 5px;
		font-size: 13.5px;
		font-weight: 600;
		img { width: 34px; height: 34px; object-fit: contain; }
	}
	.k4stk-body {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overflow-x: hidden;
		overscroll-behavior: contain;
	}
	.k4stk-masonry {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 6px;
		> div { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
	}
	.k4stk-gif {
		position: relative;
		display: block;
		width: 100%;
		padding: 0;
		border-radius: 16px;
		overflow: hidden;
		background: var(--k7-bg3, #2c2627);
		img, video {
			position: absolute;
			inset: 0;
			width: 100%;
			height: 100%;
			// п.21: гифка целиком, без обрезки
			object-fit: contain;
		}
		video { opacity: 0; transition: opacity .25s; &.pl { opacity: 1; } }
	}
	.k4stk-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(88px, 1fr));
		gap: 4px;
	}
	.k4stk-cell {
		aspect-ratio: 1;
		display: grid;
		place-items: center;
		padding: 0;
		border-radius: 18px;
		background: none;
		img { width: 86%; height: 86%; object-fit: contain; pointer-events: none; }
	}
	.k4stk-item.on { box-shadow: inset 0 0 0 3px var(--k7-acc, #a86bff); background: color-mix(in srgb, var(--k7-acc, #a86bff) 18%, transparent); }
	.k4stk-gif.on { box-shadow: 0 0 0 3px var(--k7-acc, #a86bff); }
	.k4stk-cap { font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--k7-fg2, #bdb3ad); }
	.k4stk-body .k4stk-cap { padding: 8px 4px 4px; }
	.k4stk-empty { margin: 32px 0; text-align: center; color: var(--k7-fg2, #bdb3ad); }
	.k4stk-foot {
		display: flex;
		flex: none;
		align-items: center;
		margin: 8px -4px -10px;
		flex-wrap: wrap;
		gap: 6px;
		padding: 8px 4px calc(10px + env(safe-area-inset-bottom, 0px));
		> .k4stk-cap { flex: 1 0 100%; padding-inline-start: 4px; text-transform: none; letter-spacing: 0; font-size: 13px; font-weight: 600; }
		box-shadow: 0 -1px 0 var(--k7-line, #ffffff12);
		.k4stk-ttl { height: 40px; button { font-size: 13px; } }
	}
}

.k4stk-sheet.k4stk-phone {
	min-height: 0;
	padding: 0;
	color: var(--k7-fg);

	.k4stk-search { height: 44px; margin: 0 0 8px; border-radius: 15px; background: var(--k7-bg3); box-shadow: none; }
	.k4stk-body { scrollbar-width: none; touch-action: pan-y; }
	.k4stk-masonry { display: block; }
	.k4stk-masonry > div, .k4stk-grid {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 6px;
	}
	.k4stk-item {
		width: 100%;
		min-width: 0;
		min-height: 0;
		margin: 0;
		aspect-ratio: 1 !important;
		border-radius: 14px;
		background: var(--k7-bg3);
		overflow: hidden;
	}
	.k4stk-gif :is(img, video) { object-fit: cover; }
	.k4stk-foot { padding: 0; margin: 8px 0 0; box-shadow: none; gap: 6px; }
	.k4stk-duration {
		display: flex;
		flex: 1 0 100%;
		align-items: center;
		justify-content: space-between;
		height: 20px;
		font-size: 13px;
		color: var(--k7-fg2);
	}
	.k4stk-clear { min-height: 0; height: 26px; padding: 0 6px; color: var(--k7-acc); background: transparent; font-size: 14px; }
	.k4stk-ttl {
		padding: 0;
		gap: 4px;
		background: transparent;
		button {
			min-width: 0;
			min-height: 0;
			padding: 0;
			background: var(--k7-bg3);
			&:last-child { flex: 1.55; }
			&.on { color: var(--k7-acc); background: var(--k7-bg3); box-shadow: inset 0 0 0 1.5px currentColor; }
		}
	}
}
</style>
