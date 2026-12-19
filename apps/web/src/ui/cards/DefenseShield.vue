<script setup lang="ts">
defineProps<{ value: number }>()
</script>

<template>
  <div class="relative grid h-12 w-11 place-items-center" :title="`Defense ${value}`" :aria-label="`Defense ${value}`">
    <svg viewBox="0 0 24 24" class="absolute inset-0 h-full w-full" aria-hidden="true" preserveAspectRatio="none">
      <path
        d="M12 1.5C14.6 3.5 17.6 4.2 21 4 21.7 13 18.8 19 12 22.5 5.2 19 2.3 13 3 4 6.4 4.2 9.4 3.5 12 1.5Z"
        fill="#fffdf8" stroke="#0d0b10" stroke-width="2.6" stroke-linejoin="round"
      />
    </svg>
    <span class="comic-title relative text-2xl text-white">{{ value }}</span>
  </div>
</template>
