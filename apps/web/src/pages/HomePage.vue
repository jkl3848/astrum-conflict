<script setup lang="ts">
import { RouterLink } from 'vue-router'
import { contentVersion } from '@astrum/game'
import GameLogo from '../ui/GameLogo.vue'
import { useArt } from '../lib/art'

const space = useArt(() => 'logo/space_background.webp')
/** Cover art: two heroes facing two villains. Missing art just leaves the halftone halves. */
const cast = [
  { id: 'mountain-jack', url: useArt(() => 'characters/mountain-jack.webp') },
  { id: 'eagle', url: useArt(() => 'characters/eagle.webp') },
  { id: 'blaze', url: useArt(() => 'characters/blaze.webp') },
  { id: 'wolffe', url: useArt(() => 'characters/wolffe.webp') },
]
</script>

<template>
  <section class="cover relative flex flex-1 flex-col overflow-hidden">
    <div class="absolute inset-0 bg-cover bg-center" :style="{ backgroundImage: space ? `url(${space})` : undefined }" />
    <div class="half heroes" />
    <div class="half villains" />
    <div class="bolt" />

    <div class="relative z-10 mx-auto flex max-w-3xl flex-col items-center px-4 pt-8 text-center md:pt-10">
      <GameLogo :to="undefined" max-height-class="max-h-32 md:max-h-48" priority="eager" />
      <p class="mt-4 max-w-xl text-base md:text-lg">
        Heroes and villains on a tabletop you can share with a link. Build a squad, roll the dice, knock them down.
      </p>
      <div class="mt-6 flex flex-wrap items-center justify-center gap-5">
        <RouterLink class="comic-btn text-xl" to="/play">Create Game</RouterLink>
        <RouterLink class="comic-btn secondary text-xl" to="/join">Join with Code</RouterLink>
        <RouterLink class="comic-btn secondary text-xl" to="/build">Build a Team</RouterLink>
      </div>
      <RouterLink to="/changelog" class="mt-5 text-sm underline underline-offset-4 hover:text-[var(--color-banner)]">
        What's new in v{{ contentVersion.version }}
      </RouterLink>
    </div>

    <div class="cast" aria-hidden="true">
      <div v-for="c in cast" :key="c.id" class="fig" :class="c.id">
        <img v-if="c.url.value" :src="c.url.value" alt="" draggable="false" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.cover {
  min-height: 42rem;
  --cut: 50%;
}
/* Two halftone halves, split down the middle by a lightning bolt like the cards' ability banners. */
.half {
  position: absolute;
  inset: auto 0 0 0;
  height: 46%;
}
.half.heroes {
  background: var(--dots), var(--color-hero-blue);
  clip-path: polygon(0 34%, 52% 0, 49% 48%, 53% 46%, 48% 100%, 0 100%);
}
.half.villains {
  background: var(--dots), var(--color-villain-red);
  clip-path: polygon(52% 0, 100% 34%, 100% 100%, 48% 100%, 53% 46%, 49% 48%);
}
.bolt {
  position: absolute;
  inset: auto 0 0 0;
  height: 46%;
  background: var(--color-ink);
  clip-path: polygon(
    0 34%, 52% 0, 100% 34%, 100% 36.5%, 52.4% 3%, 49.7% 45.5%, 53.8% 43.5%, 48.6% 100%,
    47.4% 100%, 52.2% 48.6%, 48.2% 50.6%, 51.4% 3%, 0 36.5%
  );
}
.cast {
  position: relative;
  z-index: 5;
  display: flex;
  flex: 1;
  align-items: flex-end;
  justify-content: space-between;
  width: min(100%, 84rem);
  min-height: 20rem;
  margin: 0 auto;
  padding: 0 1rem;
  pointer-events: none;
}
.fig {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  width: 25%;
}
/* Die-cut edge, like the standees on the board. */
.fig img {
  max-width: none;
  height: clamp(15rem, 44vh, 27rem);
  filter:
    drop-shadow(2px 0 0 #fffdf7) drop-shadow(-2px 0 0 #fffdf7) drop-shadow(0 2px 0 #fffdf7) drop-shadow(0 -2px 0 #fffdf7)
    drop-shadow(5px 6px 0 rgb(0 0 0 / 0.45));
}
.fig.eagle img { margin-bottom: 2.5rem; }
.fig.blaze img { margin-bottom: 1.5rem; }
.fig.mountain-jack img,
.fig.wolffe img { margin-bottom: 0.4rem; }
@media (max-width: 760px) {
  .fig { width: 50%; }
  .fig.mountain-jack, .fig.wolffe { display: none; }
  .fig img { height: clamp(12rem, 34vh, 18rem); }
  .cover { min-height: 38rem; }
}
</style>
