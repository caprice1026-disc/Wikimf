import type { Privacy } from './types';

export const fieldLabels = {
  collection_enabled: '全端末からのクラウド記録',
  timezone: 'タイムゾーン',
  profile_public: '公開プロフィール',
  publish_total_time: '総読書時間を公開',
  publish_achievements: '称号を公開',
};
export type Field = keyof typeof fieldLabels;
export type Changes = Partial<Pick<Privacy, Field>>;
export const fields = Object.keys(fieldLabels) as Field[];

export function remainingChanges(requested: Changes, current: Privacy): Changes {
  const remaining = { ...requested };
  for (const key of fields) if (current[key] === requested[key]) delete remaining[key];
  return remaining;
}

export function privacyPatch(changes: Changes, draft: Privacy) {
  const { profile_public, publish_total_time, publish_achievements } = draft;
  const check = changes.profile_public || changes.publish_total_time || changes.publish_achievements;
  return {
    ...changes,
    ...(changes.collection_enabled && { consent_version: 'privacy-v1' }),
    ...(check && { visibility_limit: { profile_public, publish_total_time, publish_achievements } }),
  };
}

export function saveLabel(current: Privacy, draft: Privacy, changes: Changes) {
  if (changes.profile_public === false) return '非公開にして保存';
  if (draft.profile_public && (!current.profile_public || changes.publish_total_time || changes.publish_achievements))
    return '公開して保存';
  return '設定を保存';
}

export function visibility(settings: Privacy, when: string) {
  if (!settings.profile_public) return `${when}のプロフィールは非公開です。`;
  const visible = ['共通ユーザーID', '表示名'];
  if (settings.publish_total_time) visible.push('総読書時間');
  if (settings.publish_achievements) visible.push('獲得した称号と達成条件');
  return `${when}は誰でも${visible.join('、')}を見られます。`;
}
