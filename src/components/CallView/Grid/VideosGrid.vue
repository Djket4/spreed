<!--
  - SPDX-FileCopyrightText: 2020 Nextcloud GmbH and Nextcloud contributors
  - SPDX-License-Identifier: AGPL-3.0-or-later
-->

<template>
	<!-- The call view is dark whichever theme is set, so the stripe over it and
		the controls it holds are painted with the palette of the call -->
	<div
		ref="gridWrapper"
		class="grid-main-wrapper"
		:class="{ 'is-grid': !isStripe, overlap: isOverlap }"
		:style="phoneStripeStyle"
		:data-theme-dark="isStripe || undefined">
		<div
			v-if="isStripe && !isRecording"
			class="stripe-controls-position"
			:class="{ 'stripe-controls-position--collapsed': !stripeOpen }">
			<StripeControls
				:currentPage="currentPage"
				:numberOfPages="numberOfPages"
				:hasPreviousPage="hasPreviousPage"
				:hasNextPage="hasNextPage"
				:isOpen="stripeOpen"
				:count="totalTiles"
				:people="stripPeople"
				:token="token"
				@previous="previous"
				@next="next"
				@toggle="handleClickStripeCollapse" />
		</div>
		<Transition name="stripe-collapse">
			<div v-if="!isStripe || stripeOpen" class="videos-wrapper" :class="{ 'videos-wrapper--stripe': isStripe }">
				<div :class="[isStripe ? 'stripe-wrapper' : 'grid-wrapper']">
					<NcButton
						v-if="!isStripe && !k4More && hasPreviousPage && gridWidth > 0"
						variant="tertiary-no-background"
						class="grid-navigation grid-navigation__previous"
						:aria-label="t('spreed', 'Previous page of videos')"
						@click="previous">
						<template #icon>
							<IconChevronLeft
								class="bidirectional-icon"
								fillColor="#ffffff"
								:size="20" />
						</template>
					</NcButton>
					<div
						ref="grid"
						class="grid"
						:style="gridStyle"
						@wheel="debounceHandleWheelEvent">
						<template v-if="!devMode">
							<EmptyCallView v-if="orderedVideos.length === 0 && !isStripe" class="video" :isGrid="true" />
							<VideoVue
								v-for="(callParticipantModel, index) in displayedVideos"
								:key="callParticipantModel.attributes.peerId"
								:class="{ video: !isStripe }"
								:style="tileStyle(index)"
								:data-tile-session-id="callParticipantModel.attributes.nextcloudSessionId"
								:showVideoOverlay="showVideoOverlay"
								:token="token"
								:model="callParticipantModel"
								:isGrid="true"
								:showTalkingHighlight="!isStripe"
								:isStripe="isStripe"
								:isPromoted="sharedDatas[callParticipantModel.attributes.peerId].promoted && !(isStripe && screens.length)"
								:isSelected="isSelected(callParticipantModel)"
								:sharedData="sharedDatas[callParticipantModel.attributes.peerId]"
								@clickVideo="handleClickVideo($event, callParticipantModel.attributes.peerId)" />
						</template>
						<!-- VideosGrid developer mode -->
						<template v-if="devMode">
							<div
								v-for="(key, index) in displayedVideos"
								:key="key"
								class="dev-mode-video video"
								:class="{ 'dev-mode-screenshot': screenshotMode }"
								:style="tileStyle(index)">
								<img :alt="placeholderName(key)" :src="placeholderImage(key)">
								<VideoBottomBar
									:hasShadow="false"
									:model="placeholderModel(key)"
									:sharedData="placeholderSharedData(key)"
									:token="token"
									:participantName="placeholderName(key, !screenshotMode)" />
							</div>
							<h1 v-if="!screenshotMode" class="dev-mode__title">
								Dev mode on ;-)
							</h1>
						</template>
						<LocalVideo
							v-if="!noLocalVideoReserve"
							ref="localVideo"
							class="video"
							:style="tileStyle(displayedVideos.length)"
							isGrid
							:isStripe="isStripe"
							:fitVideo="false"
							:token="token"
							:localMediaModel="localMediaModel"
							:localCallParticipantModel="localCallParticipantModel"
							@clickVideo="handleClickLocalVideo" />
						<!-- ket4tec (NAS_CLOUD#195 п.3): iPhone вертикально, с седьмого участника — последний квадрат «+N», открывает список участников.
							На других экранах не рендерится: иначе станет :last-child и сломает центрирование полосы (k7call.scss) -->
						<button
							v-if="k4More"
							type="button"
							class="k4-more-tile"
							:style="tileStyle(displayedVideos.length + 1)"
							:aria-label="'+' + k4More + ' — все участники'"
							@click="sidebarStore.showSidebar({ activeTab: 'participants' })">
							+{{ k4More }}
						</button>
					</div>
					<NcButton
						v-if="!isStripe && !k4More && hasNextPage && gridWidth > 0"
						variant="tertiary-no-background"
						class="grid-navigation grid-navigation__next"
						:aria-label="t('spreed', 'Next page of videos')"
						@click="next">
						<template #icon>
							<IconChevronRight
								class="bidirectional-icon"
								fillColor="#ffffff"
								:size="20" />
						</template>
					</NcButton>
				</div>
				<template v-if="devMode">
					<NcButton
						variant="tertiary"
						class="dev-mode__toggle"
						aria-label="Toggle screenshot mode"
						@click="screenshotMode = !screenshotMode">
						<template #icon>
							<IconChevronLeft
								v-if="!screenshotMode"
								class="bidirectional-icon"
								fillColor="#00FF41"
								:size="20" />
						</template>
					</NcButton>
					<div v-if="!screenshotMode" class="dev-mode__data">
						<span>GRID INFO</span>
						<button @click="disableDevMode">
							Disable
						</button>
						<span>Debug info</span>
						<button @click="gridDebugInformation">
							Log
						</button>
						<span>Videos (total):</span><span>{{ videosCount }}</span>
						<span>Displayed videos:</span><span>{{ displayedVideos.length }}</span>
						<span>Max per page:</span><span>~{{ videosCap }}</span>
						<span>Grid width:</span><span>{{ gridWidth }}px</span>
						<span>Grid height:</span><span>{{ gridHeight }}px</span>
						<span>Min video width:</span><span>{{ minWidth }}px</span>
						<span>Min video Height:</span><span>{{ minHeight }}px</span>
						<span>Grid aspect ratio:</span><span>{{ gridAspectRatio }}</span>
						<span>Number of pages:</span><span>{{ numberOfPages }}</span>
						<span>Current page:</span><span>{{ currentPage }}</span>
						<span>Dummies:</span><input v-model.number="dummies" type="number">
						<span>Stripe mode:</span><input v-model="devStripe" type="checkbox">
						<span>Screenshot mode:</span><input v-model="screenshotMode" type="checkbox">
					</div>
				</template>
			</div>
		</Transition>
	</div>
</template>

<script>
import { t } from '@nextcloud/l10n'
import { useMediaQuery } from '@vueuse/core'
import debounce from 'debounce'
import { computed, inject, ref, toRef, useTemplateRef, watch } from 'vue'
import NcButton from '@nextcloud/vue/components/NcButton'
import IconChevronLeft from 'vue-material-design-icons/ChevronLeft.vue'
import IconChevronRight from 'vue-material-design-icons/ChevronRight.vue'
import EmptyCallView from '../shared/EmptyCallView.vue'
import LocalVideo from '../shared/LocalVideo.vue'
import VideoBottomBar from '../shared/VideoBottomBar.vue'
import VideoVue from '../shared/VideoVue.vue'
import StripeControls from './StripeControls.vue'
import { getTalkConfig } from '../../../services/CapabilitiesManager.ts'
import { useCallViewStore } from '../../../stores/callView.ts'
import { useSidebarStore } from '../../../stores/sidebar.ts'
import { phoneStrip } from '../shared/k4peer.js' // ket4tec (NAS_CLOUD#195)
import {
	computeTilePlacements,
	getHalfColumnCount,
	GRID_GAP,
	PHONE_BAR_WIDTH,
	PHONE_GRID_GAP,
	PHONE_MAX_TILES,
	TARGET_ASPECT_RATIO,
	TILE_COLUMN_SPAN,
} from './gridLayout.ts'
import { placeholderImage, placeholderModel, placeholderName, placeholderSharedData } from './gridPlaceholders.ts'
import { useGridDimensions } from './useGridDimensions.ts'
import { usePagination } from './usePagination.ts'
import { usePhoneShown } from './usePhoneShown.ts'
import { useTileOrdering } from './useTileOrdering.ts'

// Max number of videos per page. `0`, the default value, means no cap
const videosCap = getTalkConfig('local', 'call', 'grid-limit') || 0

export default {
	name: 'VideosGrid',

	components: {
		VideoVue,
		LocalVideo,
		EmptyCallView,
		NcButton,
		StripeControls,
		VideoBottomBar,
		IconChevronLeft,
		IconChevronRight,
	},

	props: {
		/**
		 * To be set to true when the grid is in the promoted view.
		 */
		isStripe: {
			type: Boolean,
			default: false,
		},

		isSidebar: {
			type: Boolean,
			default: false,
		},

		isRecording: {
			type: Boolean,
			default: false,
		},

		callParticipantModels: {
			type: Array,
			required: true,
		},

		localMediaModel: {
			type: Object,
			required: true,
		},

		localCallParticipantModel: {
			type: Object,
			required: true,
		},

		token: {
			type: String,
			required: true,
		},

		isOverlap: {
			type: Boolean,
			default: false,
		},

		sharedDatas: {
			type: Object,
			required: true,
		},

		isLocalVideoSelectable: {
			type: Boolean,
			default: false,
		},

		screens: {
			type: Array,
			default: () => [],
		},

		showVideoOverlay: {
			type: Boolean,
			default: true,
		},
	},

	emits: ['selectVideo', 'clickLocalVideo', 'tileSize', 'tilePeers'],

	setup(props) {
		// Developer mode: If enabled it allows to debug the grid using dummy videos
		const devMode = inject('CallView:devModeEnabled', ref(false))
		const screenshotMode = inject('CallView:screenshotModeEnabled', ref(false))
		// The number of dummy videos in dev mode
		const dummies = ref(4)

		const callViewStore = useCallViewStore()

		// Template refs for the elements measured by the grid layout
		const gridWrapper = useTemplateRef('gridWrapper')
		const grid = useTemplateRef('grid')

		const stripeOpen = computed(() => callViewStore.isStripeOpen && !props.isRecording)

		// Number of tiles to lay out (clamped to `videosCap`, `0` means no cap)
		const cappedVideosCount = computed(() => {
			const count = devMode.value ? dummies.value : props.callParticipantModels.length
			return videosCap ? Math.min(videosCap, count) : count
		})

		// The grid reserves one slot for the local video, unless it is not shown
		// (recording mode).
		const noLocalVideoReserve = computed(() => props.isRecording)

		// ket4tec (NAS_CLOUD#159): тот же media, что у полосы в k7call.scss
		const k4PhonePortrait = useMediaQuery('(max-width: 500px) and (orientation: portrait)')
		// ket4tec (NAS_CLOUD#159): телефон лежа - то же правило по числу (до шести все на экране, 7+ - «+N»), плитки крупнейшие в области
		const k4PhoneLand = useMediaQuery('(max-height: 500px) and (orientation: landscape)')
		const k4Phone = computed(() => k4PhonePortrait.value || k4PhoneLand.value)
		const phoneGrid = computed(() => k4Phone.value && !props.isStripe && !devMode.value)

		const phonePortrait = computed(() => phoneGrid.value && k4PhonePortrait.value)
		const gridDimensions = useGridDimensions({
			wrapper: gridWrapper,
			grid,
			isStripe: toRef(() => props.isStripe),
			isSidebar: toRef(() => props.isSidebar),
			noLocalVideoReserve,
			// на телефоне сетка не больше шести мест: остальные уходят в «+N»
			videoCount: computed(() => (phoneGrid.value ? Math.min(cappedVideosCount.value, PHONE_MAX_TILES - 1) : cappedVideosCount.value)),
			stripeOpen,
			phonePortrait,
			phoneLandscape: computed(() => phoneGrid.value && !k4PhonePortrait.value),
		})

		// Number of grid slots (videos per page) at any given moment, clamped to
		// `videosCap` (`0` means no cap).
		// The local video always takes one slot, unless it is not shown
		// (recording mode).
		// The cap is primarily enforced by shrinking the grid layout (see
		// `computeSquareLayout`); this clamp keeps the "videos per page" math
		// consistent even before the layout has been recomputed.
		const slots = computed(() => {
			if (props.isStripe) {
				// ket4tec (NAS_CLOUD#159): одна строка; больше штатного лимита видимых потоков не монтируем, остальное - страницы полосы
				return videosCap || 9999
			}
			const gridSlots = gridDimensions.rows.value * gridDimensions.columns.value
			const slots = noLocalVideoReserve.value ? gridSlots : gridSlots - 1
			// ket4tec (NAS_CLOUD#159): с седьмого участника на телефоне - 4 собеседника, «Вы» и «+N», без страниц
			if (phoneGrid.value && cappedVideosCount.value > PHONE_MAX_TILES - 1) {
				return PHONE_MAX_TILES - 2
			}
			return videosCap ? Math.min(videosCap, slots) : slots
		})

		// Orders the tiles and keeps recently active speakers promoted to the
		// first page.
		const { orderedParticipantModels } = useTileOrdering({
			callParticipantModels: toRef(() => props.callParticipantModels),
			screens: toRef(() => props.screens),
			token: toRef(() => props.token),
			slots,
		})

		// The tiles to lay out across the grid pages. In developer mode these are
		// dummy placeholder tiles; otherwise the ordered participant models.
		const orderedVideos = computed(() => {
			if (devMode.value) {
				return Array.from(Array(dummies.value).keys())
			}

			return orderedParticipantModels.value
		})

		const videosCount = computed(() => orderedVideos.value.length)

		const {
			currentPage,
			numberOfPages,
			currentPageBounds,
			hasNextPage,
			hasPreviousPage,
			next,
			previous,
		} = usePagination(videosCount, slots)

		// The window of the ordered videos shown on the current page
		// ket4tec (NAS_CLOUD#159): телефон вертикально, 7+ участников - 4 собеседника без страниц, говорящий всегда среди них
		const phoneMore = computed(() => phoneGrid.value && !noLocalVideoReserve.value && !devMode.value && orderedVideos.value.length > PHONE_MAX_TILES - 1)
		const phoneShown = usePhoneShown(
			computed(() => (devMode.value ? [] : orderedVideos.value)),
			computed(() => orderedVideos.value.find((model) => props.sharedDatas[model.attributes?.peerId]?.promoted)?.attributes.peerId ?? null),
			PHONE_MAX_TILES - 2,
		)
		watch(phoneMore, (on) => {
			if (on) {
				currentPage.value = 0
			}
		}, { immediate: true })

		const displayedVideos = computed(() => (phoneMore.value ? phoneShown.value : orderedVideos.value.slice(...currentPageBounds.value)))

		// Reset current page when switching between stripe and full grid,
		// as the previous page is meaningless in the new mode.
		// The grid layout itself is recomputed by `useGridDimensions`.
		watch(() => props.isStripe, () => {
			currentPage.value = 0
		})

		return {
			orderedVideos,
			currentPage,
			numberOfPages,
			displayedVideos,
			hasNextPage,
			hasPreviousPage,
			next,
			previous,
			phoneMore,
			devMode,
			dummies,
			screenshotMode,
			videosCap,
			callViewStore,
			sidebarStore: useSidebarStore(), // ket4tec (NAS_CLOUD#195)
			k4Phone,
			phonePortrait,
			gridWrapper,
			grid,
			stripeOpen,
			noLocalVideoReserve,
			...gridDimensions,
		}
	},

	data() {
		return {
			debounceHandleWheelEvent: () => {},
		}
	},

	computed: {
		// Number of video components (it does not include the local video)
		videosCount() {
			if (!this.isStripe && this.orderedVideos.length === 0) {
				// Count the emptycontent as a grid element
				return 1
			}

			return this.orderedVideos.length
		},

		videoWidth() {
			return (this.gridWidth - GRID_GAP * (this.columns - 1)) / this.columns
		},

		videoHeight() {
			return (this.gridHeight - GRID_GAP * (this.rows - 1)) / this.rows
		},

		// Number of tiles rendered on the current page. The local video takes a
		// tile of the grid, unless no slot is reserved for it.
		totalTiles() {
			return this.displayedVideos.length + (this.noLocalVideoReserve ? 0 : 1)
		},

		// Placement of every tile of the grid, in the order they are rendered.
		// The empty call view has a layout of its own, so its tiles keep the
		// default placement.
		tilePlacements() {
			if (this.orderedVideos.length === 0) {
				return []
			}

			return computeTilePlacements({
				totalTiles: this.totalTiles + (!this.isStripe && this.k4More ? 1 : 0),
				rows: this.rows,
				columns: this.columns,
			})
		},

		// ket4tec (NAS_CLOUD#195 п.5): мини-аватары на свёрнутой кнопке «Камеры · N»
		stripPeople() {
			return this.callParticipantModels.slice(0, 3).map(({ attributes: a }) => ({
				id: a.actorId || a.userId || a.peerId,
				source: a.actorType || (a.userId ? 'users' : 'guests'),
				name: a.name || '',
			}))
		},

		// ket4tec (NAS_CLOUD#195 п.3): больше шести — 4 собеседника, «Вы» и «+N» (скрытые собеседники)
		k4More() {
			if (!this.k4Phone) {
				return 0
			}
			if (!this.isStripe) {
				// сетка: «Вы» + все собеседники > 6 (в записи своей плитки нет)
				return this.phoneMore ? this.orderedVideos.length - (PHONE_MAX_TILES - 2) : 0
			}
			// ket4tec (NAS_CLOUD#159): без показа экрана полоса - один ряд с прокруткой, «+N» не нужен
			return this.screens.length && this.totalTiles > 6 ? this.totalTiles - 5 : 0
		},

		// ket4tec (NAS_CLOUD#195 п.3): квадраты полосы на iPhone вертикально (применяет k7call.scss в своём media)
		phoneStripeStyle() {
			if (!this.isStripe) {
				return undefined
			}
			const { sq, rows } = phoneStrip(this.totalTiles)
			return { '--k4-sq': sq + 'px', '--k4-rows': rows }
		},

		// ket4tec (NAS_CLOUD#159): сетка квадратов по центру; полоса - flex в k7call.scss. Плитка занимает две половинки столбца
		// (см. computeTilePlacements), чтобы неполный ряд вставал по центру.
		gridStyle() {
			if (this.isStripe || !this.side) {
				return undefined
			}
			const gap = this.phonePortrait && this.totalTiles === 3 ? PHONE_GRID_GAP : GRID_GAP
			return {
				gridTemplateColumns: `repeat(${getHalfColumnCount(this.columns)}, ${(this.side - gap) / 2}px)`,
				...(gap !== GRID_GAP ? { '--grid-gap': `${gap}px` } : {}),
				gridTemplateRows: `repeat(${this.rows}, ${this.tileHeight || this.side}px)`,
				justifyContent: 'center',
				alignContent: 'center',
				...(this.barShift ? { paddingInlineStart: `${PHONE_BAR_WIDTH}px` } : {}),
			}
		},

		devStripe: {
			get() {
				return this.isStripe
			},

			set(value) {
				this.callViewStore.setCallViewMode({ token: this.token, isGrid: !value, clearLast: false, manual: true })
			},
		},
	},

	watch: {
		displayedVideos: {
			immediate: true,
			handler(videos) {
				this.$emit('tilePeers', videos.map((model) => model.attributes?.peerId).filter(Boolean))
			},
		},

		// ket4tec (NAS_CLOUD#375): высота плитки (CSS px) для выбора слоя simulcast в CallView
		tileHeight: {
			immediate: true,
			handler(height) {
				this.$emit('tileSize', height)
			},
		},
	},

	mounted() {
		this.debounceHandleWheelEvent = debounce(this.handleWheelEvent, 50)

		if (OC.debug) {
			OCA.Talk.gridDebugInformation = this.gridDebugInformation
			OCA.Talk.gridDevModeEnable = this.enableDevMode
		}
	},

	beforeUnmount() {
		this.debounceHandleWheelEvent.clear?.()

		if (OC.debug) {
			OCA.Talk.gridDebugInformation = undefined
			OCA.Talk.gridDevModeEnable = undefined
		}
	},

	methods: {
		t,
		gridDebugInformation() {
			console.info('Grid debug information', {
				minWidth: this.minWidth,
				minHeight: this.minHeight,
				videosCap: this.videosCap,
				targetAspectRatio: TARGET_ASPECT_RATIO,
				videosCount: this.videosCount,
				videoWidth: this.videoWidth,
				videoHeight: this.videoHeight,
				devicePixelRatio: window.devicePixelRatio,
				dpiFactor: this.dpiFactor,
				dpiAwareMinWidth: this.dpiAwareMinWidth,
				dpiAwareMinHeight: this.dpiAwareMinHeight,
				gridAspectRatio: this.gridAspectRatio,
				columns: this.columns,
				rows: this.rows,
				numberOfPages: this.numberOfPages,
				bodyWidth: document.body.clientWidth,
				bodyHeight: document.body.clientHeight,
				gridWidth: this.grid?.clientWidth,
				gridHeight: this.grid?.clientHeight,
			})
		},

		// Placeholder data for devMode and screenshotMode
		placeholderImage,
		placeholderName,
		placeholderModel,
		placeholderSharedData,

		enableDevMode() {
			this.screenshotMode = false
			this.devMode = true
		},

		disableDevMode() {
			this.screenshotMode = false
			this.devMode = false
		},

		handleWheelEvent(event) {
			if (this.gridWidth <= 0) {
				return
			}

			if (this.isStripe) {
				this.grid.scrollLeft += event.deltaY // ket4tec (NAS_CLOUD#159): колесо листает полосу
				return
			}

			if (this.phoneMore) {
				return // ket4tec (NAS_CLOUD#159): без страниц
			}

			if (event.deltaY < 0 && this.hasPreviousPage) {
				this.previous()
			} else if (event.deltaY > 0 && this.hasNextPage) {
				this.next()
			}
		},

		handleClickStripeCollapse() {
			this.callViewStore.setCallViewMode({ token: this.token, isStripeOpen: !this.stripeOpen, clearLast: false })
		},

		handleClickVideo(event, peerId) {
			console.debug('selected-video peer id', peerId)
			this.$emit('selectVideo', peerId)
		},

		handleClickLocalVideo() {
			this.$emit('clickLocalVideo')
		},

		// Explicit placement of a tile in the grid. Columns are counted in half
		// columns, which the grid flips on its own in RTL layouts.
		tileStyle(index) {
			if (this.isStripe) {
				return undefined
			}
			const placement = this.tilePlacements[index]
			if (!placement) {
				return undefined
			}

			return {
				gridRow: placement.row,
				gridColumn: `${placement.column} / span ${TILE_COLUMN_SPAN}`,
			}
		},

		isSelected(callParticipantModel) {
			return callParticipantModel.attributes.peerId === this.callViewStore.selectedVideoPeerId
		},
	},
}

</script>

<style lang="scss" scoped>
.grid-main-wrapper {
	--navigation-position: calc(var(--default-grid-baseline) * 2);
	// Align with STRIPE_HEIGHT in gridLayout.ts
	--stripe-height: 150px;
	position: relative;
	width: 100%;
}

.grid-main-wrapper.is-grid {
	height: 100%;
}

// Not named `wrapper`: the root of VideoBottomBar is, and the root of a child
// component is given the scope of its parent, so the rules below would be its
// own as well
.videos-wrapper {
	width: 100%;
	height: 100%;
	display: flex;
	position: relative;
	bottom: 0;
	inset-inline-start: 0;

	&--stripe {
		height: var(--stripe-height);
		margin-block-start: var(--grid-gap);
	}
}

// The stripe takes its room from the promoted area, so it is collapsed and
// expanded by its height rather than by a transform: the promoted area is laid
// out again on every frame of the transition and follows the stripe instead of
// jumping once it is over.
.stripe-collapse-enter-active,
.stripe-collapse-leave-active {
	overflow: hidden;
	transition: height var(--animation-slow) ease-in-out;
}

// The height of the stripe is given by a class, which the transition has to win
// over whichever order the two end up in
.videos-wrapper.stripe-collapse-enter-from,
.videos-wrapper.stripe-collapse-leave-to {
	height: 0;
}

.grid {
	display: grid;
	height: 100%;
	width: 100%;

	row-gap: var(--grid-gap);
	column-gap: var(--grid-gap);

	// The grid is laid out in half columns, so a tile takes two of them by
	// default. Explicitly placed tiles set their own start line but keep that
	// span (see `TILE_COLUMN_SPAN`).
	> * {
		grid-column: span 2;
	}

}

.grid-wrapper {
	width: 100%;
	min-width: 0;
	position: relative;
	flex: 1 0 auto;
}

.stripe-wrapper {
	width: 100%;
	min-width: 0;
	position: relative;
	// The stripe keeps its height while it is collapsed or expanded, so that its
	// tiles slide out of the way instead of being squashed on the way
	flex: 0 0 auto;
	height: var(--stripe-height);
	// Kept out of the grid itself, whose measured height is the height of its
	// tiles
	padding-block: var(--grid-gap);
	// Keeps the tiles off the rounded corners of the card
	padding-inline: var(--grid-gap);

	// ket4tec (NAS_CLOUD#195 п.1): тёмной подложки под полосой нет — плитки лежат прямо на фоне звонка

	// A stripe overlapping the promoted video takes no card of its own, which
	// would band that video across: its tiles - the self camera, the only one
	// left in a one to one call - are lifted off the call by a shadow instead
	.overlap & :deep(.localVideoContainer),
	.overlap & :deep(.video-container-grid) {
		box-shadow: 0 0px 10px rgba(0, 0, 0, 0.5);
	}
}

.dev-mode-video {
	position: relative;

	&:not(.dev-mode-screenshot) {
		outline: 1px solid #00FF41;
		color: #00FF41;
	}

	img {
		object-fit: cover;
		height: 100%;
		width: 100%;
		border-radius: var(--border-radius-element, calc(var(--default-clickable-area) / 2));
	}

	// The bottom bar of the tile
	.wrapper {
		position: absolute;
	}
}

.dev-mode__title {
	position: absolute;
	/* stylelint-disable-next-line csstools/use-logical */
	left: var(--default-clickable-area);
	color: #00FF41;
	z-index: 1;
	line-height: 120px;
	font-weight: 900;
	font-size: 100px !important;
	top: 88px;
	opacity: 25%;
}

.dev-mode__toggle {
	position: fixed !important;
	/* stylelint-disable-next-line csstools/use-logical */
	left: 20px;
	top: calc(2 * var(--header-height));
}

.dev-mode__data {
	direction: ltr;
	font-family: monospace;
	position: fixed;
	color: #00FF41;
	/* stylelint-disable-next-line csstools/use-logical */
	left: 20px;
	top: calc(2 * var(--header-height) + 40px);
	padding: 5px;
	background: rgba(0, 0, 0, 0.8);
	border: 1px solid #00FF41;
	display: grid;
	grid-template-columns: 165px 75px;
	align-items: center;
	justify-content: flex-start;
	z-index: 2;

	& span {
		text-overflow: ellipsis;
		overflow: hidden;
		white-space: nowrap;
	}
	& input {
		max-width: 65px;
		height: 22.5px !important;
		min-height: unset;
		margin: 0;
	}
}

.stripe-controls-position {
	position: absolute;
	top: calc(var(--default-grid-baseline) * 3);
	inset-inline-end: calc(var(--default-grid-baseline) * 3);
	z-index: 2;
	transition: top var(--animation-slow) ease-in-out;

	// A collapsed stripe holds no tile to sit over, and no room of its own to
	// sit in, so the controls take the room above it
	&--collapsed {
		top: calc(-1 * (var(--clickable-area-small) + var(--grid-gap) + var(--grid-gap)));
	}
}

.grid-navigation {
	z-index: 2;
	opacity: .7;

	.grid-wrapper & {
		position: absolute;
		top: calc(50% - var(--default-clickable-area) / 2);

		&__previous {
			inset-inline-start: calc(var(--default-grid-baseline) * 2);
		}

		&__next {
			inset-inline-end: calc(var(--default-grid-baseline) * 2);
		}
	}

	#call-container:hover & {
		background-color: rgba(0, 0, 0, 0.1) !important;

		&:hover,
		&:focus {
			opacity: 1;
			background-color: rgba(0, 0, 0, 0.2) !important;
		}
	}

	.overlap & {
		inset-inline-end: var(--grid-gap);
	}

	&:active {
		/* needed again to override default active button style */
		background: none;
	}
}

// Kept last in the stylesheet so it overrides the transitions declared above,
// which it only ties with on specificity
@media (prefers-reduced-motion: reduce) {
	.stripe-collapse-enter-active,
	.stripe-collapse-leave-active,
	.stripe-controls-position {
		transition: none;
	}
}

</style>
