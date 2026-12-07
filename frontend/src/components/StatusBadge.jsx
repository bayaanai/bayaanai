import React from "react";

const STATUS_LABELS = {
  uploaded: "Uploaded",
  transcribing: "Processing",
  transcribed: "Transcribed",
  edited: "Edited",
  summarized: "Summarized",
  failed: "Failed",
};

export default function StatusBadge({ status }) {
  const label = STATUS_LABELS[status] || status || "Unknown";
  let extraClass = "";
  if (status === "summarized") {
    extraClass = "badge-solid";
  } else if (status === "transcribed" || status === "edited") {
    extraClass = "badge-outline-strong";
  } else if (status === "failed") {
    extraClass = "badge-dashed";
  }
  return <span className={`badge ${extraClass}`}>{label}</span>;
}
