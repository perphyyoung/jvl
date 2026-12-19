<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { CommitDetailsState, JjFileChange } from '@shared/types';
import { post } from '../bridge';

interface PersonDisplay {
  name: string;
  email: string;
  hasEmail: boolean;
  fullTime: string;
  relTime: string;
}

const SECONDS_PER_YEAR = 365.25 * 24 * 60 * 60;
const SECONDS_PER_MONTH = SECONDS_PER_YEAR / 12;
const JUST_NOW_FUTURE_MS = 5000;

const props = defineProps<{ state: CommitDetailsState }>();
const draft = ref(props.state.draft);
const copied = ref<'change' | 'commit' | undefined>(undefined);

watch(
  () => props.state,
  (state) => {
    if (state.draft !== draft.value) {
      draft.value = state.draft;
    }
  },
);

const entry = computed(() => props.state.entry);
const immutable = computed(() => entry.value?.is_immutable === true);
const dirty = computed(() => draft.value !== props.state.persisted);
const files = computed<JjFileChange[]>(() => entry.value?.changes ?? []);

const changeIdParts = computed(() => {
  const current = entry.value;
  if (!current) {
    return { part: '', rest: '', offset: '', hasShortId: false, shortId: '' };
  }
  const [part = '', offset = ''] = current.change_id.split('/');
  const shortId = current.change_id_shortest ?? '';
  const hasShortId = shortId.length > 0 && part.startsWith(shortId);
  return {
    part,
    rest: hasShortId ? part.slice(shortId.length) : '',
    offset,
    hasShortId,
    shortId,
  };
});

const author = computed<PersonDisplay | undefined>(() => (entry.value ? personDisplay(entry.value.author) : undefined));
const committer = computed<PersonDisplay | undefined>(() =>
  entry.value ? personDisplay(entry.value.committer) : undefined,
);

function formatFullTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function getRelativeTimeString(timestamp: string): string {
  const time = new Date(timestamp).getTime();
  if (Number.isNaN(time)) {
    return timestamp;
  }
  const diffMs = Date.now() - time;
  if (diffMs > -JUST_NOW_FUTURE_MS && diffMs < 0) {
    return 'just now';
  }
  if (diffMs <= -JUST_NOW_FUTURE_MS) {
    return timestamp;
  }
  const seconds = Math.floor(diffMs / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const weeks = Math.floor(days / 7);
  const months = Math.floor(seconds / SECONDS_PER_MONTH);
  const years = Math.floor(seconds / SECONDS_PER_YEAR);
  const units: Array<[number, string]> = [
    [years, 'year'],
    [months, 'month'],
    [weeks, 'week'],
    [days, 'day'],
    [hours, 'hour'],
    [minutes, 'minute'],
    [seconds, 'second'],
  ];
  for (const [amount, unit] of units) {
    if (amount > 0) {
      return `${amount} ${unit}${amount > 1 ? 's' : ''} ago`;
    }
  }
  return 'just now';
}

function personDisplay(person: { name: string; email: string; timestamp: string }): PersonDisplay {
  const hasName = Boolean(person.name) && person.name !== '•';
  const hasEmail = Boolean(person.email);
  return {
    name: hasName ? person.name : hasEmail ? person.email : '(no name set)',
    email: hasEmail ? person.email : '(no email set)',
    hasEmail,
    fullTime: formatFullTime(person.timestamp),
    relTime: getRelativeTimeString(person.timestamp),
  };
}

function onInput(): void {
  post({ type: 'draft', payload: { description: draft.value } });
}

function save(): void {
  if (immutable.value || !dirty.value || props.state.saving) {
    return;
  }
  post({ type: 'save', payload: { description: draft.value } });
}

function revert(): void {
  post({ type: 'revert' });
}

function onKeydown(event: KeyboardEvent): void {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    save();
  }
}

function copy(text: string, kind: 'change' | 'commit'): void {
  void navigator.clipboard
    .writeText(text)
    .then(() => {
      copied.value = kind;
    })
    .catch(() => undefined);
}

function openFile(change: JjFileChange): void {
  post({ type: 'openFile', payload: { path: change.path, status: change.status } });
}

function statusLetter(change: JjFileChange): string {
  switch (change.status) {
    case 'added':
      return 'A';
    case 'deleted':
      return 'D';
    case 'renamed':
      return 'R';
    case 'copied':
      return 'C';
    default:
      return 'M';
  }
}
</script>

<template>
  <div class="commit-details-root" data-testid="jvl-commit-details-root">
    <div v-if="!entry" class="empty-state">Loading…</div>
    <template v-else>
      <div class="commit-details-pills">
        <span v-if="entry.is_immutable" class="chip chip-immutable">Immutable</span>
        <span v-if="entry.is_empty" class="chip chip-empty">Empty</span>
        <span v-if="entry.conflict" class="chip chip-conflict">Conflicted</span>
        <span
          v-for="bookmark in entry.bookmarks"
          :key="`b-${bookmark.name}-${bookmark.remote ?? ''}`"
          class="chip"
          :class="bookmark.remote ? 'chip-remote' : 'chip-bookmark'"
        >
          {{ bookmark.name }}
        </span>
        <span v-for="tag in entry.tags ?? []" :key="`t-${tag}`" class="chip chip-tag">
          {{ tag }}
        </span>
      </div>
      <div class="commit-details-meta">
        <div class="commit-details-ids">
          <div class="commit-details-id-row">
            <span class="commit-details-id-label">Change:</span>
            <span
              class="commit-details-id-value change"
              :class="{ immutable: entry.is_immutable }"
              :title="entry.change_id"
            >
              <template v-if="changeIdParts.hasShortId">
                <span class="change-id-prefix">{{ changeIdParts.shortId }}</span>
                <span v-if="changeIdParts.rest" class="change-id-rest">{{ changeIdParts.rest }}</span>
              </template>
              <template v-else>{{ changeIdParts.part }}</template>
              <span v-if="changeIdParts.offset" class="change-id-offset">/{{ changeIdParts.offset }}</span>
            </span>
            <button
              type="button"
              class="commit-details-copy"
              :class="{ copied: copied === 'change' }"
              title="Copy Change ID"
              @click="copy(entry.change_id, 'change')"
            >
              <i class="codicon" :class="copied === 'change' ? 'codicon-check' : 'codicon-copy'" aria-hidden="true"></i>
            </button>
          </div>
          <div class="commit-details-id-row">
            <span class="commit-details-id-label">Commit:</span>
            <span class="commit-details-id-value" :title="entry.commit_id">
              {{ entry.commit_id.slice(0, 12) }}
            </span>
            <button
              type="button"
              class="commit-details-copy"
              :class="{ copied: copied === 'commit' }"
              title="Copy Commit ID"
              @click="copy(entry.commit_id, 'commit')"
            >
              <i class="codicon" :class="copied === 'commit' ? 'codicon-check' : 'codicon-copy'" aria-hidden="true"></i>
            </button>
          </div>
        </div>
        <div class="commit-details-people">
          <div v-if="author" class="commit-details-person">
            <span class="person-label">Author:</span>
            <strong class="person-name">{{ author.name }}</strong>
            <span class="person-email" :class="{ 'no-email': !author.hasEmail }" :title="'<' + author.email + '>'"
              >&lt;{{ author.email }}&gt;</span
            >
            <span class="person-dot" aria-hidden="true">•</span>
            <time class="person-time" :datetime="entry.author.timestamp" :title="author.fullTime">{{
              author.relTime
            }}</time>
          </div>
          <div v-if="committer" class="commit-details-person">
            <span class="person-label">Committer:</span>
            <strong class="person-name">{{ committer.name }}</strong>
            <span class="person-email" :class="{ 'no-email': !committer.hasEmail }" :title="'<' + committer.email + '>'"
              >&lt;{{ committer.email }}&gt;</span
            >
            <span class="person-dot" aria-hidden="true">•</span>
            <time class="person-time" :datetime="entry.committer.timestamp" :title="committer.fullTime">{{
              committer.relTime
            }}</time>
          </div>
        </div>
      </div>
      <div class="commit-details-message-header">
        <h3>Message</h3>
        <div class="commit-details-actions">
          <button
            type="button"
            data-testid="jvl-commit-details-revert"
            :disabled="immutable || !dirty || props.state.saving"
            @click="revert"
          >
            Revert
          </button>
          <button
            type="button"
            class="primary"
            data-testid="jvl-commit-details-save"
            :disabled="immutable || !dirty || props.state.saving"
            @click="save"
          >
            {{ props.state.saving ? 'Saving…' : dirty ? 'Save Changes' : 'Saved' }}
          </button>
        </div>
      </div>
      <textarea
        v-model="draft"
        class="commit-details-message"
        data-testid="jvl-commit-details-message"
        :disabled="immutable"
        @input="onInput"
        @keydown="onKeydown"
      ></textarea>
      <div v-if="immutable" class="commit-details-readonly">Read-only</div>
      <div v-if="props.state.error" class="commit-details-error">{{ props.state.error }}</div>
      <div class="commit-details-files">
        <h3>Changed Files ({{ files.length }})</h3>
        <div v-if="files.length === 0" class="empty-group">No changed files.</div>
        <button
          v-for="change in files"
          :key="change.path"
          type="button"
          class="commit-details-file"
          data-testid="jvl-commit-details-file"
          @click="openFile(change)"
        >
          <span class="status-letter" :class="`status-${change.status}`">{{ statusLetter(change) }}</span>
          <span class="change-name" :title="change.path">{{ change.path }}</span>
          <span v-if="change.conflicted" class="conflict-tag">conflict</span>
        </button>
      </div>
    </template>
  </div>
</template>
