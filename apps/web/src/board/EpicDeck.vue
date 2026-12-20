<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { SRGBColorSpace, TextureLoader, type Texture } from 'three'
import { loadArtUrl } from '../lib/art'

/** A player's Epic Deck, face down on the table beside the map. Its height is the cards left. */
const props = defineProps<{ position: [number, number, number]; count: number }>()
const h = computed(() => props.count * 0.07)
const back = shallowRef<Texture | null>(null)
void loadArtUrl('logo/card_back.webp').then((url) => {
  if (!url) return
  new TextureLoader().load(url, (t) => {
    t.colorSpace = SRGBColorSpace
    t.anisotropy = 8
    back.value = t
  })
})
</script>

<template>
  <TresGroup v-if="count" :position="position">
    <TresMesh :key="count" :position="[0, h / 2, 0]" cast-shadow>
      <TresBoxGeometry :args="[1.7, h, 2.38]" />
      <TresMeshLambertMaterial color="#e9e1d4" />
    </TresMesh>
    <TresMesh :position="[0, h + 0.008, 0]" :rotation-x="-Math.PI / 2" receive-shadow>
      <TresPlaneGeometry :args="[1.7, 2.38]" />
      <TresMeshLambertMaterial v-if="back" key="art" :map="back" />
      <TresMeshLambertMaterial v-else key="plain" color="#6b3a5a" />
    </TresMesh>
  </TresGroup>
</template>
