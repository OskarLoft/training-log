import React from "react";
import { Platform, Text as SystemText, TextInput as SystemTextInput } from "react-native";

export const fontFamily = Platform.select({
  web: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
  ios: "System",
  android: "sans-serif",
  default: "sans-serif",
});

const base = { fontFamily };
export function Text({ style, ...props }) {
  return <SystemText {...props} style={[base, style]} />;
}
export function TextInput({ style, ...props }) {
  return <SystemTextInput {...props} style={[base, style]} />;
}
