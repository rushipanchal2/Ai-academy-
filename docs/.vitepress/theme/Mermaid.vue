<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import { useData } from "vitepress";

const props = defineProps<{ code: string }>();
const svg = ref("");
const error = ref("");
const { isDark } = useData();
let seq = 0;

async function render() {
  // Loaded lazily in the browser only: keeps mermaid (large) out of the SSR bundle and off pages without diagrams.
  const { default: mermaid } = await import("mermaid");
  mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: isDark.value ? "dark" : "default" });
  try {
    const id = `mmd-${Math.random().toString(36).slice(2)}-${seq++}`;
    svg.value = (await mermaid.render(id, decodeURIComponent(props.code))).svg;
    error.value = "";
  } catch (e) {
    error.value = String(e);
  }
}

onMounted(render);
watch(isDark, render);
</script>

<template>
  <div class="mermaid-diagram">
    <div v-if="svg" v-html="svg" />
    <pre v-else-if="error">{{ error }}</pre>
    <pre v-else>{{ decodeURIComponent(code) }}</pre>
  </div>
</template>

<style scoped>
.mermaid-diagram { margin: 16px 0; overflow-x: auto; }
.mermaid-diagram :deep(svg) { max-width: 100%; height: auto; }
</style>
