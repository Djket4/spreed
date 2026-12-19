<!--
  - SPDX-FileCopyrightText: 2020 Nextcloud GmbH and Nextcloud contributors
  - SPDX-License-Identifier: AGPL-3.0-or-later
-->

<script setup lang="ts">
import { t } from '@nextcloud/l10n'
import { computed, h, nextTick, ref } from 'vue'
import NcIconSvgWrapper from '@nextcloud/vue/components/NcIconSvgWrapper'
import NcSelect from '@nextcloud/vue/components/NcSelect'
import IconMicrophoneOutline from 'vue-material-design-icons/MicrophoneOutline.vue'
import IconVideoOutline from 'vue-material-design-icons/VideoOutline.vue'
import IconVolumeHighOutline from '../../../img/material-icons/volume-high-outline.svg?raw'

type NcSelectOption = { id: string | null, label: string }
type MediaDeviceInfoWithFallbackLabel = MediaDeviceInfo & { fallbackLabel: string }

const props = withDefaults(defineProps<{
	kind: 'audioinput' | 'audiooutput' | 'videoinput'
	devices: MediaDeviceInfoWithFallbackLabel[]
	deviceId?: string | null
	enabled?: boolean
}>(), {
	deviceId: undefined,
	enabled: true,
})

const emit = defineEmits<{
	refresh: []
	'update:deviceId': [value: string | null]
}>()

const deviceOptions = computed<NcSelectOption[]>(() => {
	const kindDevices = props.devices.filter((device) => device.kind === props.kind)
		.map((device) => ({
			id: device.deviceId,
			// ket4tec 9Б п.4: «По умолчанию - Динамик» — дефис в тире
			label: (device.label || device.fallbackLabel).replace(/ - /g, ' – '),
		}))
	if (props.kind === 'audiooutput') {
		return kindDevices
	}
	return [...kindDevices, { id: null, label: t('spreed', 'None') }]
})
const wheelOpen = ref(false)
const draftIndex = ref(0)
const wheel = ref<HTMLElement | null>(null)
const deviceTitle = computed(() => props.kind === 'videoinput' ? 'Камера' : props.kind === 'audioinput' ? 'Микрофон' : 'Динамик')

/** Center the pending choice without emitting intermediate scroll positions. */
function scrollToDraft() {
	wheel.value?.scrollTo({ top: draftIndex.value * 44, behavior: 'instant' })
}
/** Keep the active device until the user confirms a new one. */
function openWheel() {
	emit('refresh')
	draftIndex.value = Math.max(0, deviceOptions.value.findIndex((option) => option.id === props.deviceId))
	wheelOpen.value = true
	nextTick(scrollToDraft)
}
/** Round the scroll offset to the nearest 44px row. */
function onWheelScroll() {
	if (wheel.value) {
		draftIndex.value = Math.max(0, Math.min(deviceOptions.value.length - 1, Math.round(wheel.value.scrollTop / 44)))
	}
}
/** Only the checkmark or Enter commits the pending choice. */
function acceptWheel() {
	const selected = deviceOptions.value[draftIndex.value]
	if (selected) {
		updateDeviceId(selected.id)
	}
	wheelOpen.value = false
}

const deviceOptionsAvailable = computed(() => deviceOptions.value.length > 1)

const deviceIcon = computed(() => {
	switch (props.kind) {
		case 'audioinput': return IconMicrophoneOutline
		case 'audiooutput': return h(NcIconSvgWrapper, { svg: IconVolumeHighOutline, size: 20 })
		case 'videoinput': return IconVideoOutline
		default: return null
	}
})
const deviceSelectorPlaceholder = computed(() => {
	switch (props.kind) {
		case 'audioinput': return deviceOptionsAvailable.value ? t('spreed', 'Select microphone') : t('spreed', 'No microphone available')
		case 'audiooutput': return deviceOptionsAvailable.value ? t('spreed', 'Select speaker') : t('spreed', 'No speaker available')
		case 'videoinput': return deviceOptionsAvailable.value ? t('spreed', 'Select camera') : t('spreed', 'No camera available')
		default: return ''
	}
})

const deviceSelectedOption = computed<NcSelectOption | null>({
	get: () => {
		const found = deviceOptions.value.find((option) => option.id === props.deviceId)
		if (found || deviceOptionsAvailable.value) {
			return found ?? null
		}
		// ket4tec: списка устройств нет (Safari до разрешения) — отключённое поле не должно быть пустым
		const label = props.kind === 'audioinput' ? 'Микрофон по умолчанию' : props.kind === 'audiooutput' ? 'Динамик по умолчанию' : 'Камера не найдена'
		return { id: null, label }
	},
	set: (value) => {
		updateDeviceId(value?.id ?? null)
	},
})

/**
 * Update deviceId if passes required checks
 *
 * @param deviceId selected NcSelect option to update with
 */
function updateDeviceId(deviceId: NcSelectOption['id']) {
	// The deviceSelectedOption may be the same as before yet a change
	// could be triggered if media permissions are granted, which would
	// update the label.
	if (deviceId === props.deviceId) {
		return
	}

	// The previous selected option changed due to the device being
	// disconnected, so ignore it as it was not explicitly changed by
	// the user.
	if (props.deviceId && !deviceOptions.value.find((option) => option.id === props.deviceId)) {
		return
	}

	// Ignore device change on initial loading of the settings dialog.
	if (typeof props.deviceId === 'undefined') {
		return
	}

	emit('update:deviceId', deviceId)
}
</script>

<template>
	<div class="media-devices-selector">
		<component
			:is="deviceIcon"
			class="media-devices-selector__icon"
			:size="20" />

		<button
			class="media-devices-selector__mobile"
			:aria-label="deviceTitle + ' — ' + (deviceSelectedOption?.label || deviceSelectorPlaceholder)"
			type="button"
			:disabled="!enabled || !deviceOptionsAvailable"
			@click="openWheel">
			{{ deviceSelectedOption?.label || deviceSelectorPlaceholder }} <span aria-hidden="true">⌄</span>
		</button>
		<NcSelect
			v-model="deviceSelectedOption"
			:inputId="`device-selector-${props.kind}`"
			:options="deviceOptions"
			label="label"
			:aria-label-combobox="t('spreed', 'Select a device')"
			:clearable="false"
			:searchable="false"
			:placeholder="deviceSelectorPlaceholder"
			:disabled="!enabled || !deviceOptionsAvailable"
			@open="$emit('refresh')" />

		<slot name="extraAction" />
		<Teleport v-if="wheelOpen" to="body">
			<div class="device-wheel-shade" @click="wheelOpen = false" />
			<div
				class="device-wheel"
				role="dialog"
				aria-modal="true"
				:aria-label="deviceTitle"
				@keydown.esc.stop="wheelOpen = false">
				<div class="device-wheel__head">
					<button type="button" aria-label="Отменить" @click="wheelOpen = false">
						×
					</button>
					<strong>{{ deviceTitle }}</strong>
					<label class="device-wheel__native">☷
						<select v-model.number="draftIndex" :aria-label="`Системный список: ${deviceTitle}`" @change="scrollToDraft">
							<option v-for="(option, index) in deviceOptions" :key="index" :value="index">{{ option.label }}</option>
						</select>
					</label>
					<button type="button" aria-label="Готово" @click="acceptWheel">
						✓
					</button>
				</div>
				<div
					ref="wheel"
					class="device-wheel__rotor"
					role="listbox"
					:aria-label="deviceTitle"
					tabindex="0"
					@scroll.passive="onWheelScroll"
					@keydown.up.prevent="draftIndex = Math.max(0, draftIndex - 1); scrollToDraft()"
					@keydown.down.prevent="draftIndex = Math.min(deviceOptions.length - 1, draftIndex + 1); scrollToDraft()"
					@keydown.enter.prevent="acceptWheel">
					<button
						v-for="(option, index) in deviceOptions"
						:key="index"
						type="button"
						role="option"
						:aria-selected="index === draftIndex"
						@click="draftIndex = index; scrollToDraft()">
						{{ option.label }}
					</button>
				</div>
			</div>
		</Teleport>
	</div>
</template>

<style lang="scss" scoped>
.media-devices-selector {
	display: flex;
	gap: var(--default-grid-baseline);
	margin: calc(2 * var(--default-grid-baseline)) 0;
	align-items: center;

	&__icon {
		display: flex;
		justify-content: center;
		align-items: center;
		flex-shrink: 0;
		margin-inline-end: var(--default-grid-baseline);
	}

	:deep(.v-select.select) {
		width: 100%;
		min-width: 0;
		margin: 0;
	}

	:deep(.icon-vue) {
		min-width: auto;
		width: 20px;
	}
}

.media-devices-selector__mobile { display: none; }
@media (max-width: 500px) {
	.media-devices-selector__mobile { display: flex; justify-content: space-between; align-items: center; width: 100%; min-height: 48px; padding: 0 16px 0 48px; border: 0; border-radius: 16px; background: var(--k7-bg3); color: var(--k7-fg); text-align: start; }
	.media-devices-selector__mobile:disabled { opacity: .55; }
	.media-devices-selector :deep(.v-select.select) { display: none !important; }
	.device-wheel-shade { position: fixed; inset: 0; z-index: 100001; background: #0003; }
	.device-wheel { position: fixed; z-index: 100002; inset: auto 14px max(14px, env(safe-area-inset-bottom)) 14px; padding: 12px 10px 8px; border-radius: 24px; background: var(--k7-bg2); color: var(--k7-fg); box-shadow: 0 8px 24px #0003; }
	.device-wheel__head { display: flex; align-items: center; justify-content: center; gap: 8px; }
	.device-wheel__head > button { border: 0; border-radius: 50%; width: 44px; height: 44px; font-size: 22px; background: var(--k7-bg3); color: var(--k7-fg); }
	.device-wheel__head > button:first-child { margin-inline-end: auto; }
	.device-wheel__head > button:last-child { margin-inline-start: auto; background: var(--k7-acc); color: white; }
	.device-wheel__native { position: relative; color: var(--k7-acc); font-size: 22px; }
	.device-wheel__native select { position: absolute; inset: 0; width: 100%; opacity: 0; }
	.device-wheel__rotor { height: 220px; overflow-y: auto; padding: 88px 0; box-sizing: border-box; scroll-snap-type: y mandatory; scrollbar-width: none; overscroll-behavior: contain; }
	.device-wheel__rotor > button { display: block; width: 100%; height: 44px; border: 0; border-radius: 12px; background: transparent; color: var(--k7-fg); scroll-snap-align: center; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.device-wheel__rotor > button[aria-selected="true"] { background: var(--k7-bg3); font-weight: 700; }
}
</style>
