import { translate } from "@/i18n"
import type { AvatarKey } from "@/types/domain"

// Shipped with the app under public/avatars, so they load with no API call.
export const avatarPresetSources: Record<AvatarKey, string> = {
  "avatar-01": "/avatars/robot.webp",
  "avatar-02": "/avatars/mushroom.webp",
  "avatar-03": "/avatars/fox.webp",
  "avatar-04": "/avatars/owl.webp",
  "avatar-05": "/avatars/astronaut-cat.webp",
  "avatar-06": "/avatars/octopus.webp",
}

const avatarPresetIndexes: Record<AvatarKey, number> = {
  "avatar-01": 1,
  "avatar-02": 2,
  "avatar-03": 3,
  "avatar-04": 4,
  "avatar-05": 5,
  "avatar-06": 6,
}

export function getAvatarPresetLabel(avatarKey: AvatarKey) {
  return translate("avatars.preset", { index: avatarPresetIndexes[avatarKey] })
}
