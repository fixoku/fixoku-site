const STAGE_TOKENS = Object.freeze({
  PRIMARY: "primary",
  MIDDLE: "middle",
  HIGH: "high",
  ADULT: "adult",
});

const SERVICE_TOKENS = Object.freeze({
  FAST_READING: "reading",
  PARAGRAPH: "paragraph",
});

const MODE_TOKENS = Object.freeze({
  INDIVIDUAL: "individual",
  GROUP: "group",
});

const TRAINER_DELIVERY_MODES = new Set(["TRAINER_LED", "HYBRID"]);

export const studentTrainingMappingError = (code, details = undefined) => Object.assign(new Error(code), {
  code,
  status: 409,
  details,
});

export function canonicalStudentTrainingProgramSlug({ educationStage, serviceType, serviceMode }) {
  const stage = STAGE_TOKENS[String(educationStage || "").toUpperCase()];
  const service = SERVICE_TOKENS[String(serviceType || "").toUpperCase()];
  const mode = MODE_TOKENS[String(serviceMode || "").toUpperCase()];
  if (!stage || !service || !mode) return null;
  // Paragraph is currently offered as an individual service only. A group
  // product must never be silently mapped to a reading or another stage.
  if (service === "paragraph" && mode !== "individual") return null;
  return `fixoku-student-${stage}-${service}-${mode}`;
}

async function readRequirements(client, versionId, educationStage) {
  const rows = (await client.query(`
    select pc.id as component_id,
      coalesce(pc.physical_product_id, pc.reference_id) as product_id,
      pp.sku, pp.title, pp.product_type, pp.r6_product_type,
      pp.service_type, pp.service_mode,
      exists(
        select 1 from r6_product_stage_scopes scope
        where scope.physical_product_id=coalesce(pc.physical_product_id, pc.reference_id)
          and scope.education_stage=$2::education_stage
      ) as stage_match
    from package_components pc
    left join physical_products pp on pp.id=coalesce(pc.physical_product_id, pc.reference_id)
    where pc.package_version_id=$1
      and pc.component_type='TRAINER_SERVICE'
      and pc.is_active=true
    order by pc.display_order, pc.id
  `, [versionId, educationStage])).rows;
  const problems = [];
  const required = [];
  for (const row of rows) {
    if (!row.product_id || !row.product_type || !row.r6_product_type || row.r6_product_type !== "TRAINING_SERVICE" || !row.service_type || !row.service_mode || !row.stage_match) {
      problems.push({ componentId: row.component_id, productId: row.product_id, reason: "TRAINING_SERVICE_METADATA_INVALID" });
      continue;
    }
    const slug = canonicalStudentTrainingProgramSlug({ educationStage, serviceType: row.service_type, serviceMode: row.service_mode });
    if (!slug) {
      problems.push({ componentId: row.component_id, productId: row.product_id, reason: "TRAINING_PROGRAM_CANONICAL_MAPPING_UNSUPPORTED" });
      continue;
    }
    const programs = (await client.query(`
      select id, slug
      from training_programs
      where slug=$1 and audience='STUDENT' and status='PUBLISHED'
    `, [slug])).rows;
    if (programs.length !== 1) {
      problems.push({ componentId: row.component_id, productId: row.product_id, slug, reason: programs.length ? "TRAINING_PROGRAM_CANONICAL_MAPPING_AMBIGUOUS" : "TRAINING_PROGRAM_CANONICAL_PROGRAM_MISSING" });
      continue;
    }
    required.push({ componentId: row.component_id, productId: row.product_id, slug, trainingProgramId: programs[0].id });
  }
  const duplicatePrograms = required.filter((item, index, all) => all.findIndex((candidate) => candidate.trainingProgramId === item.trainingProgramId) !== index);
  if (duplicatePrograms.length) problems.push({ reason: "TRAINING_PROGRAM_CANONICAL_MAPPING_AMBIGUOUS", trainingProgramIds: [...new Set(duplicatePrograms.map((item) => item.trainingProgramId))] });
  return { required, problems };
}

export async function synchronizeStudentTrainingDefinitions(client, versionId, educationStage) {
  const resolved = await readRequirements(client, versionId, educationStage);
  if (resolved.problems.length) throw studentTrainingMappingError("TRAINING_PROGRAM_CANONICAL_MAPPING_REQUIRED", { problems: resolved.problems });
  const existing = (await client.query("select training_program_id,delivery_mode from package_entitlement_definitions where package_version_id=$1 order by training_program_id", [versionId])).rows;
  const byProgram = new Map(existing.map((row) => [String(row.training_program_id), String(row.delivery_mode || "").toUpperCase()]));
  const requiredIds = new Set(resolved.required.map((item) => String(item.trainingProgramId)));
  // Preserve existing rows when the canonical mapping is unchanged. Other
  // tables can reference these rows, and delete/reinsert needlessly changes
  // identity and can violate RESTRICT constraints.
  for (const item of resolved.required) {
    const priorMode = byProgram.get(String(item.trainingProgramId));
    const deliveryMode = TRAINER_DELIVERY_MODES.has(priorMode) ? priorMode : "TRAINER_LED";
    if (byProgram.has(String(item.trainingProgramId))) {
      await client.query(
        "update package_entitlement_definitions set delivery_mode=$1 where package_version_id=$2 and training_program_id=$3",
        [deliveryMode, versionId, item.trainingProgramId],
      );
    } else {
      await client.query(
        "insert into package_entitlement_definitions(package_version_id,training_program_id,delivery_mode) values($1,$2,$3)",
        [versionId, item.trainingProgramId, deliveryMode],
      );
    }
  }
  for (const row of existing) {
    if (!requiredIds.has(String(row.training_program_id))) {
      await client.query(
        "delete from package_entitlement_definitions where package_version_id=$1 and training_program_id=$2",
        [versionId, row.training_program_id],
      );
    }
  }
  return { required: resolved.required, removedObsolete: existing.filter((row) => !requiredIds.has(String(row.training_program_id))).length };
}

export async function validateStudentTrainingDefinitions(client, versionId, educationStage) {
  const resolved = await readRequirements(client, versionId, educationStage);
  const definitions = (await client.query("select training_program_id,delivery_mode from package_entitlement_definitions where package_version_id=$1 order by training_program_id", [versionId])).rows;
  const expected = new Map(resolved.required.map((item) => [String(item.trainingProgramId), item]));
  const actual = new Map(definitions.map((row) => [String(row.training_program_id), String(row.delivery_mode || "").toUpperCase()]));
  const problems = [...resolved.problems];
  for (const item of resolved.required) {
    const mode = actual.get(String(item.trainingProgramId));
    if (!mode || !TRAINER_DELIVERY_MODES.has(mode)) problems.push({ trainingProgramId: item.trainingProgramId, slug: item.slug, reason: "TRAINING_PROGRAM_DEFINITION_MISSING_OR_INVALID" });
  }
  for (const row of definitions) {
    if (!expected.has(String(row.training_program_id))) problems.push({ trainingProgramId: row.training_program_id, reason: "TRAINING_PROGRAM_DEFINITION_OBSOLETE" });
  }
  return { problems, expected: [...expected.values()], definitions };
}
