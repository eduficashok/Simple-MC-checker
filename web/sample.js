/* Sample report (fictional patient) and a prepared demo result for it.
   The demo result is shown only when no API key is saved, and is labelled as a demo. */
window.MCT_SAMPLE = {
  text: `RIVERBEND FAMILY MEDICINE
Office visit note

Patient: Meena Krishnan          DOB: 03/14/1967          Sex: F
Date of service: 11/18/2026      Provider: Arun Prakash, MD
Visit type: Established patient, 3-month follow-up

CHIEF COMPLAINT
Follow-up of diabetes and blood pressure. Burning pain in both feet. Knee pain for 2 weeks.

HISTORY OF PRESENT ILLNESS
59-year-old woman with type 2 diabetes mellitus, hypertension and hyperlipidemia, here for a 3-month follow-up. She reports burning and tingling in both feet for about 4 months, worse at night. Fasting home glucose readings run 160 to 210. She takes metformin 1000 mg twice daily and is not on insulin. Home blood pressure readings are mostly 145 to 155 over 90. She tolerates atorvastatin without muscle pain. She also reports knee pain for 2 weeks that started after gardening, with no swelling, locking or giving way.

EXAMINATION
BP 152/94, pulse 78, BMI 27.8.
Feet: skin intact, no ulcers. Monofilament sensation decreased at the toes and forefoot on both sides. Vibration sense reduced at both great toes.
Knee: no effusion, full range of motion, mild tenderness along the medial joint line.

RESULTS
Point-of-care HbA1c performed in the office today on a CLIA-waived analyzer: 8.4% (7.6% three months ago).
Lipid panel from 11/10/2026 reviewed: LDL 84 mg/dL.

ASSESSMENT AND PLAN
1. Type 2 diabetes mellitus with diabetic polyneuropathy, not at goal. HbA1c 8.4%. Continue metformin 1000 mg twice daily. Start empagliflozin 10 mg daily. Start gabapentin 300 mg at bedtime for neuropathic pain. Diabetic foot care reviewed.
2. Essential hypertension, not controlled. Increase lisinopril from 10 mg to 20 mg daily. Recheck blood pressure in 4 weeks.
3. Hyperlipidemia, stable on atorvastatin 20 mg. Continue.
4. Knee pain, likely a strain from gardening. Acetaminophen as needed. Return if not better in 2 weeks.
5. Possible early diabetic nephropathy. Urine microalbumin/creatinine ratio sent to an outside lab today.

Electronically signed: Arun Prakash, MD, 11/18/2026 4:52 PM`,

  result: {
    document_ok: true,
    document_note: '',
    encounter: {
      patient_name: 'Meena Krishnan',
      age: '59',
      sex: 'F',
      date_of_service: '11/18/2026',
      provider: 'Arun Prakash, MD',
      facility: 'Riverbend Family Medicine',
      setting: 'outpatient',
      document_type: 'Office visit note',
      coding_basis: 'Professional, office visit: ICD-10-CM with CPT and HCPCS',
    },
    clinical_summary:
      'Established patient seen for follow-up of type 2 diabetes with polyneuropathy, uncontrolled hypertension and hyperlipidemia, plus 2 weeks of knee pain. In-office HbA1c was 8.4%. Diabetes and blood pressure medicines were adjusted and gabapentin was started.',
    diagnoses: [
      {
        code: 'E11.42',
        description: 'Type 2 diabetes mellitus with diabetic polyneuropathy',
        role: 'first_listed',
        poa: 'na',
        evidence: 'Type 2 diabetes mellitus with diabetic polyneuropathy, not at goal',
        rationale:
          'The provider documents the diabetes and the polyneuropathy as one linked condition, so the combination code applies. Diabetes follow-up is the main reason for the visit, so it is listed first.',
        confidence: 'high',
        risk_adjustment: 'CMS-HCC: diabetes with chronic complications',
        format_ok: true,
      },
      {
        code: 'I10',
        description: 'Essential (primary) hypertension',
        role: 'secondary',
        poa: 'na',
        evidence: 'Essential hypertension, not controlled',
        rationale: 'Uncontrolled hypertension is still reported with I10. It was assessed and the lisinopril dose was raised.',
        confidence: 'high',
        risk_adjustment: '',
        format_ok: true,
      },
      {
        code: 'E78.5',
        description: 'Hyperlipidemia, unspecified',
        role: 'secondary',
        poa: 'na',
        evidence: 'Hyperlipidemia, stable on atorvastatin 20 mg',
        rationale: 'The note says only "hyperlipidemia" with no type, so the unspecified code is the most specific one supported.',
        confidence: 'high',
        risk_adjustment: '',
        format_ok: true,
      },
      {
        code: 'M25.569',
        description: 'Pain in unspecified knee',
        role: 'secondary',
        poa: 'na',
        evidence: 'Knee pain, likely a strain from gardening',
        rationale:
          'The strain is documented as "likely", so in the outpatient setting the symptom is coded instead. No side is documented, which leaves the unspecified-knee code.',
        confidence: 'low',
        risk_adjustment: '',
        format_ok: true,
      },
      {
        code: 'Z79.84',
        description: 'Long term (current) use of oral hypoglycemic drugs',
        role: 'secondary',
        poa: 'na',
        evidence: 'She takes metformin 1000 mg twice daily and is not on insulin',
        rationale: 'The patient is on oral diabetes medicine and the note states she is not on insulin, so Z79.84 is added and Z79.4 is not.',
        confidence: 'high',
        risk_adjustment: '',
        format_ok: true,
      },
    ],
    procedures: [
      {
        code: '99214',
        code_system: 'CPT',
        description: 'Office visit, established patient, moderate medical decision making',
        modifiers: [],
        units: 1,
        dx_pointers: ['E11.42', 'I10', 'E78.5', 'M25.569'],
        evidence: 'Visit type: Established patient, 3-month follow-up',
        rationale: 'Problems and risk both reach the moderate level, and two of the three MDM elements set the level. Time is not documented.',
        confidence: 'high',
        format_ok: true,
      },
      {
        code: '83036',
        code_system: 'CPT',
        description: 'Glycated hemoglobin (HbA1c) test',
        modifiers: [
          { modifier: 'QW', reason: 'The test was run in the office on a CLIA-waived analyzer.', format_ok: true },
        ],
        units: 1,
        dx_pointers: ['E11.42'],
        evidence: 'Point-of-care HbA1c performed in the office today on a CLIA-waived analyzer: 8.4%',
        rationale: 'The HbA1c was performed in the office, so the practice reports it. It is tied to the diabetes diagnosis.',
        confidence: 'medium',
        format_ok: true,
      },
    ],
    em: {
      applicable: true,
      code: '99214',
      basis: 'mdm',
      problems:
        'Two chronic illnesses not at treatment goal (diabetes, hypertension), one stable chronic illness and one acute uncomplicated problem. Moderate.',
      data: 'HbA1c result reviewed, lipid panel reviewed, urine microalbumin/creatinine ratio ordered. Data is not the deciding element here.',
      risk: 'Prescription drug management: lisinopril increased, empagliflozin and gabapentin started. Moderate.',
      time_documented: '',
      rationale: 'Problems and risk are both moderate, which supports 99214 for an established patient.',
    },
    queries: [
      {
        topic: 'Which knee is affected',
        question:
          'The note documents knee pain for 2 weeks but does not state the side. Please document the affected knee: right, left, both, or unable to determine.',
        why_it_matters: 'M25.569 (unspecified knee) is assigned for now. A documented side allows M25.561 or M25.562.',
      },
      {
        topic: 'Status of the diabetes',
        question:
          'The diabetes is documented as "not at goal" with an HbA1c of 8.4%. Please clarify the current status of the diabetes, for example: with hyperglycemia, without hyperglycemia, other, or unable to determine.',
        why_it_matters: '"Not at goal" alone does not support a hyperglycemia code. If hyperglycemia is documented, E11.65 would be added.',
      },
    ],
    edits: [
      {
        severity: 'warning',
        title: 'QW depends on the analyzer and the CLIA certificate',
        detail: '83036 with QW applies only when the test is run on a CLIA-waived device under a certificate of waiver. Confirm the practice\'s certificate type.',
      },
      {
        severity: 'info',
        title: 'No modifier 25 on the visit',
        detail: 'The only other service is a lab test, which has no global period, so 99214 is reported without modifier 25.',
      },
      {
        severity: 'info',
        title: 'HbA1c frequency limits',
        detail: 'Payers limit how often HbA1c testing is covered. The last test was three months ago; confirm that against the payer\'s policy.',
      },
    ],
    not_coded: [
      {
        item: 'Possible early diabetic nephropathy',
        reason: 'Documented as "possible". Uncertain diagnoses are not coded for outpatient encounters.',
      },
      {
        item: 'Knee strain',
        reason: 'Documented as "likely". The knee pain is coded instead.',
      },
      {
        item: 'Urine microalbumin/creatinine ratio',
        reason: 'Sent to an outside lab, which bills for the test.',
      },
    ],
    meta: { model: 'demo', seconds: 0, demo: true },
  },
};
