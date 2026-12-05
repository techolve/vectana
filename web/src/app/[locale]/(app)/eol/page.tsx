"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { EOL_STATUSES, type EolFinding } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { Input } from "@/components/ui/input";
import { Empty, ErrorText, OptionSelect, PageHeader, SecurityTabs } from "@/components/common";
import { EolTable } from "@/components/eol-table";

export default function EolPage() {
  const t = useTranslations("eol");
  const tNav = useTranslations("nav");
  const [status, setStatus] = useState("attention");
  const [q, setQ] = useState("");
  const query =
    status === "attention" ? "status=eol&status=approaching" : status ? `status=${status}` : "";
  const { data, error } = useApi<EolFinding[]>(`/eol?${query}`);

  const needle = q.trim().toLowerCase();
  const rows = (data ?? []).filter(
    (f) => !needle || [f.project_name, f.product, f.product_label, f.version].some((s) => s.toLowerCase().includes(needle)),
  );

  return (
    <>
      <PageHeader
        title={tNav("security")}
        description={t("description")}
      />
      <SecurityTabs active="eol" />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Input className="w-48" placeholder={t("product")} value={q} onChange={(e) => setQ(e.target.value)} />
        <OptionSelect
          value={status}
          onValueChange={setStatus}
          options={[
            { value: "attention", label: t("attention") },
            { value: "", label: t("allStatuses") },
            ...EOL_STATUSES.map((s) => ({ value: s, label: t(`statusLabel.${s}`) })),
          ]}
        />
      </div>
      <ErrorText>{error}</ErrorText>
      {data && (rows.length === 0 ? <Empty>{t("empty")}</Empty> : <EolTable findings={rows} showProject />)}
    </>
  );
}
