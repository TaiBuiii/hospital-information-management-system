export type Role = 'ADMIN' | 'RECEPTIONIST' | 'NURSE' | 'DOCTOR' | 'PARACLINICAL'
export type ParaType = 'LAB' | 'IMAGING'
export type EncounterStatus =
  | 'REGISTERED'
  | 'WAITING_EXAM'
  | 'IN_PROGRESS'
  | 'WAITING_RESULTS'
  | 'RESULTS_REVIEW'
  | 'COMPLETED'
export type OrderStatus = 'ORDERED' | 'RECEIVED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED'
export type DispositionType = 'DISCHARGED_WITH_RX' | 'FOLLOW_UP' | 'TRANSFER' | 'ADMISSION' | 'DEATH'
export type HistoryCategory = 'PERSONAL' | 'ALLERGY' | 'HABIT' | 'FAMILY'

export interface Page<T> {
  items: T[]
  total: number
  page: number
  size: number
}

export interface Department {
  id: number
  code: string
  name: string
  description: string | null
}
export interface Icd10 {
  code: string
  name_vi: string
  name_en: string
  category: string | null
}
export interface Ingredient {
  code: string
  name: string
}
export interface Drug {
  code: string
  name: string
  strength: string
  form: string
  unit: string
  ingredients: Ingredient[]
}
export interface Loinc {
  internal_code: string
  loinc_code: string
  name: string
  specimen: string
  unit: string | null
  ref_low: number | null
  ref_high: number | null
}
export interface Service {
  code: string
  name: string
  type: ParaType
  description: string | null
}

export interface AccountBrief {
  id: number
  username: string
  full_name: string
  role: Role
}
export interface Account extends AccountBrief {
  paraclinical_type: ParaType | null
  department: Department | null
  status: 'ACTIVE' | 'LOCKED'
  version: number
  created_at: string
}
export interface Me extends Account {
  permissions: string[]
}

export interface PatientBrief {
  id: number
  pid: string
  cccd: string
  full_name: string
  dob: string
  age: number
  gender: 'MALE' | 'FEMALE' | 'OTHER'
  status: 'ALIVE' | 'DECEASED'
}
export interface Patient extends PatientBrief {
  surname: string
  forename: string
  address: string | null
  phone: string | null
  insurance_number: string | null
  insurance_expiry: string | null
  private_insurance: string | null
  version: number
  created_at: string
}

export interface Encounter {
  id: number
  code: string
  patient: PatientBrief
  department: Department
  attending_doctor: AccountBrief | null
  room: string | null
  registered_at: string
  registered_date: string
  queue_number: number
  status: EncounterStatus
  chief_complaint: string
  is_priority: boolean
  insurance_used: boolean
  completed_at: string | null
  version: number
}

export interface Vitals {
  id: number
  encounter_id: number
  measured_at: string
  pulse: number
  systolic_bp: number
  diastolic_bp: number
  temperature: number
  respiratory_rate: number
  height_cm: number
  weight_kg: number
  spo2: number | null
  bmi: number
  version: number
}

export interface Examination {
  id: number
  encounter_id: number
  symptoms: string | null
  findings: string | null
  treatment_plan: string | null
  version: number
}

export interface Diagnosis {
  id: number
  encounter_id: number
  icd10: Icd10
  type: 'PROVISIONAL' | 'FINAL'
  is_primary: boolean
  note: string | null
  diagnosed_at: string
  version: number
}

export interface History {
  id: number
  patient_id: number
  category: HistoryCategory
  name: string
  icd10: Icd10 | null
  ingredient: Ingredient | null
  status: 'ACTIVE' | 'RESOLVED'
  occurred_on: string | null
  note: string | null
  version: number
}

export interface RxItem {
  id: number
  drug: Drug
  strength: string
  dosage: string
  route: string | null
  frequency: string | null
  duration_days: number | null
  quantity: number
  instructions: string
}
export interface Prescription {
  id: number
  encounter_id: number
  doctor: AccountBrief
  prescribed_at: string
  status: 'ORDERED' | 'CANCELLED'
  note: string | null
  items: RxItem[]
  version: number
}

export interface Order {
  id: number
  encounter: { id: number; code: string; status: EncounterStatus; patient: PatientBrief; department: Department }
  service: Service
  type: ParaType
  ordering_doctor: AccountBrief
  ordered_at: string
  status: OrderStatus
  clinical_note: string | null
  version: number
}

export interface LabItem {
  id: number
  loinc: Loinc
  value: number
  unit: string | null
  ref_low: number | null
  ref_high: number | null
  flag: 'L' | 'N' | 'H' | null
}
export interface LabResult {
  id: number
  order_id: number
  conclusion: string | null
  submitted_at: string | null
  items: LabItem[]
  version: number
}
export interface Image {
  id: number
  original_name: string
  mime: string
  size: number
  uploaded_at: string
}
export interface ImagingResult {
  id: number
  order_id: number
  conclusion: string | null
  submitted_at: string | null
  images: Image[]
  version: number
}
export interface OrderResult {
  order: Order
  lab: LabResult | null
  imaging: ImagingResult | null
}

export interface Disposition {
  id: number
  type: DispositionType
  follow_up_date: string | null
  target_department: Department | null
  note: string | null
  confirmed_at: string
}

export interface PatientRecord {
  patient: Patient
  history: History[]
  encounters: {
    encounter: Encounter
    vitals: Vitals[]
    examination: Examination | null
    diagnoses: Diagnosis[]
    prescriptions: Prescription[]
    orders: { id: number; service: string; type: ParaType; status: OrderStatus; ordered_at: string }[]
    dispositions: Disposition[]
  }[]
}

export interface PatientStats {
  total_encounters: number
  total_orders: number
  total_prescriptions: number
  vitals: Vitals[]
}

export interface ReportSummary {
  date_from: string
  date_to: string
  total_encounters: number
  total_orders: number
  encounters_per_day: { date: string; count: number }[]
  top_services: { code: string; name: string; type: ParaType; count: number }[]
  encounters_per_department: { code: string; name: string; count: number }[]
}
