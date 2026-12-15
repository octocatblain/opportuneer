-- Target industries, editable in the app (My Workspace → AI usage → Industries). Seeded with the built-in presets.
CREATE TABLE "IndustryPreset" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "keywords" TEXT[],
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "IndustryPreset_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "IndustryPreset_key_key" ON "IndustryPreset"("key");

INSERT INTO "IndustryPreset" ("id", "key", "label", "keywords", "sortOrder") VALUES
  ('ind_finance', 'finance', 'Finance: SACCOs, microfinance, insurance', ARRAY['sacco*', 'microfinance', 'mfb', 'insurance', 'insurer*', 'bank', 'banking', 'lending', 'pension*', 'cooperative society', 'assurance', 'underwriting']::TEXT[], 0),
  ('ind_health', 'health', 'Health, pharma & regulators', ARRAY['hospital*', 'clinic*', 'pharma*', 'healthcare', 'medical', 'laborator*', 'regulator*', 'diagnostic*', 'patients']::TEXT[], 1),
  ('ind_logistics', 'logistics', 'Logistics, manufacturing, agribusiness', ARRAY['logistics', 'freight', 'shipping', 'manufactur*', 'factory', 'agribusiness', 'agricultur*', 'farmer*', 'dairy', 'tea estate*', 'coffee', 'supply chain', 'warehous*', 'distributor*', 'fmcg']::TEXT[], 2),
  ('ind_services', 'services', 'Hospitality, tourism, retail, education', ARRAY['hotel*', 'hospitality', 'tourism', 'safari*', 'retail*', 'supermarket*', 'school*', 'universit*', 'college', 'restaurant*', 'real estate']::TEXT[], 3),
  ('ind_technology', 'technology', 'Technology & software', ARRAY['software', 'saas', 'tech*', 'cloud', 'cyber*', 'fintech', 'app development', 'it services', 'data centre']::TEXT[], 4),
  ('ind_telecom-media', 'telecom-media', 'Telecoms, media & marketing', ARRAY['telecom*', 'mobile network', 'broadcast*', 'media', 'publishing', 'advertising', 'agency', 'marketing agency', 'isp']::TEXT[], 5),
  ('ind_energy-construction', 'energy-construction', 'Energy, construction & infrastructure', ARRAY['energy', 'solar', 'utilit*', 'oil', 'gas', 'construction', 'engineering firm', 'infrastructure', 'contractor*', 'real estate developer*', 'mining']::TEXT[], 6),
  ('ind_public-ngo', 'public-ngo', 'Government, NGOs & development', ARRAY['ngo', 'non-profit', 'nonprofit', 'foundation', 'ministry', 'county government', 'united nations', 'donor', 'development partner*', 'charity', 'public sector']::TEXT[], 7),
  ('ind_professional', 'professional', 'Professional services (legal, accounting, consulting)', ARRAY['law firm', 'legal', 'accounting firm', 'audit*', 'consulting', 'consultancy', 'advisory', 'recruitment', 'tax']::TEXT[], 8),
  ('ind_ecommerce-consumer', 'ecommerce-consumer', 'E-commerce & consumer goods', ARRAY['e-commerce', 'ecommerce', 'marketplace', 'consumer goods', 'cosmetic*', 'fashion', 'online store', 'delivery']::TEXT[], 9);
