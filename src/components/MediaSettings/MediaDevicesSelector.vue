<!--
  - SPDX-FileCopyrightText: 2020 Nextcloud GmbH and Nextcloud contributors
  - SPDX-License-Identifier: AGPL-3.0-or-later
-->

<script setup lang="ts">
import { t } from '@nextcloud/l10n'
import { computed, h } from 'vue'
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
	compact?: boolean
	muted?: boolean
}>(), {
	deviceId: undefined,
	enabled: true,
	compact: false,
	muted: false,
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
const deviceTitle = computed(() => props.kind === 'videoinput' ? 'Камера' : props.kind === 'audioinput' ? 'Микрофон' : 'Динамик')
const compactDeviceLabel = computed(() => {
	if (!deviceOptionsAvailable.value && props.kind !== 'audiooutput') {
		return 'Недоступно'
	}
	if (props.muted && props.kind !== 'audiooutput') {
		return props.kind === 'audioinput' ? 'Выключен' : 'Выключена'
	}
	const label = (deviceSelectedOption.value?.label || '').replace(/^по умолчанию\s*[–—-]\s*/i, '')
	if (/^(по умолчанию|default)$/i.test(label)) {
		// The system output may be a headset, even if Safari supplies no route name.
		return 'Авто'
	}
	if (props.kind === 'videoinput') {
		if (/телеобъектив|telephoto/i.test(label)) {
			return 'Телекамера'
		}
		if (/передн|front/i.test(label)) {
			return 'Передняя'
		}
		if (/задн|основн|back|rear/i.test(label)) {
			return 'Задняя'
		}
		return label || 'Камера'
	}
	if (props.kind === 'audioinput') {
		return /iphone/i.test(label) ? 'iPhone' : label || 'Микрофон'
	}
	return /динамик/i.test(label) ? 'Динамик' : label || 'Динамик'
})

// Native options carry stable ids, including null for a disabled microphone/camera.
// Reordering the refreshed list while the picker is open must not select a different device.
const nativeDevice = computed({
	get: () => props.compact && props.muted ? null : props.deviceId,
	set: (id: string | null) => updateDeviceId(id),
})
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
	if (deviceId === props.deviceId && !(props.compact && props.muted && deviceId !== null)) {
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
	<div class="media-devices-selector" :class="{ 'k7-compact-picker': props.compact }">
		<component
			:is="deviceIcon"
			v-if="!props.compact"
			class="media-devices-selector__icon"
			:size="20" />

		<label :class="props.compact ? 'k7-compact-picker__label' : 'media-devices-selector__mobile'">
			<template v-if="props.compact">
				<span class="k7-compact-picker__title">{{ kind === 'audiooutput' ? 'Звук' : deviceTitle }}</span>
				<span class="k7-compact-picker__value">{{ compactDeviceLabel }}</span>
			</template>
			<span v-else>{{ deviceSelectedOption?.label || deviceSelectorPlaceholder }}</span>
			<span :class="{ 'k7-compact-picker__chevron': props.compact }" aria-hidden="true">⌄</span>
			<select
				v-model="nativeDevice"
				:aria-label="deviceTitle"
				:disabled="!enabled || !deviceOptionsAvailable"
				@focus="emit('refresh')">
				<option v-for="option in deviceOptions" :key="option.id ?? 'no-device'" :value="option.id">
					{{ option.label }}
				</option>
			</select>
		</label>
		<template v-if="!props.compact">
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
		</template>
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
.k7-compact-picker {
	display: block;
	width: 100%;
	min-width: 0;
	margin: 0;
	&__label { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) auto; min-height: 44px; align-content: center; gap: 1px 3px; width: 100%; min-width: 0; overflow: hidden; color: var(--k7-fg); }
	&__title { grid-column: 1; font-size: 12px; line-height: 14px; opacity: .7; }
	&__value { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; line-height: 20px; font-weight: 600; }
	&__chevron { grid-column: 2; grid-row: 1 / 3; align-self: center; line-height: 20px; }
	&__label:has(select:disabled) &__chevron { visibility: hidden; }
	select { position: absolute; inset: 0; width: 100%; height: 100%; max-height: none; margin: 0; opacity: 0; font-size: 16px; }
}
@media (max-width: 500px), (max-height: 500px) and (orientation: landscape) and (pointer: coarse) {
	.media-devices-selector :deep(.v-select.select) { display: none !important; }
	.media-devices-selector__mobile {
		position: relative;
		display: flex;
		justify-content: space-between;
		align-items: center;
		box-sizing: border-box;
		width: 100%;
		min-height: 48px;
		padding: 6px 16px 6px 48px;
		gap: 8px;
		border-radius: 16px;
		background: var(--k7-bg3);
		color: var(--k7-fg);
		font-weight: 600;
		overflow-wrap: anywhere;
		&:has(:disabled) { opacity: .55; }
		&:focus-within { outline: 2px solid var(--k7-acc); }

		// The entire row is a real select. Safari handles the picker, scrolling and cancellation.
		select {
			position: absolute;
			inset: 0;
			width: 100%;
			height: 100%;
			max-width: none;
			margin: 0;
			opacity: 0;
			font-size: 16px;
		}
	}
	.media-devices-selector:has(.media-devices-speaker-test-button) .media-devices-selector__mobile > span:first-child { padding-inline-end: 48px; }
}
</style>
