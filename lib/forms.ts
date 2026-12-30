import { validateSubmittedValue } from "../backend/src/form-validation";

export type FormFieldCategory = "basic" | "choice" | "advanced" | "special" | "security";

export type FormFieldType =
  // Basic
  | "text"
  | "textarea"
  | "email"
  | "number"
  | "phone"
  | "url"
  | "password"
  | "hidden"
  // Choice
  | "select"
  | "multiselect"
  | "radio"
  | "checkbox"
  | "toggle"
  | "yesno"
  // Advanced
  | "date"
  | "time"
  | "datetime"
  | "file"
  | "multifile"
  | "image"
  | "signature"
  | "color"
  | "range"
  | "rating"
  | "html"
  | "heading"
  | "paragraph"
  | "divider"
  | "pagebreak"
  // Special
  | "name"
  | "first_name"
  | "last_name"
  | "full_name"
  | "address"
  | "country"
  | "state"
  | "city"
  | "zip"
  | "website"
  | "currency"
  | "consent"
  | "recaptcha";

export interface FormFieldOption {
  label: string;
  value: string;
  is_default?: boolean;
}

export interface FormConditionRule {
  field_key: string;
  operator: "equals" | "not_equals" | "contains" | "not_empty" | "empty" | "gt" | "lt";
  value: string;
}

export interface FormFieldConditions {
  enabled?: boolean;
  logic?: "AND" | "OR";
  action?: "show" | "hide" | "require";
  rules?: FormConditionRule[];
}

export interface FormFieldValidation {
  min_length?: number;
  max_length?: number;
  min_value?: number;
  max_value?: number;
  allowed_chars?: "any" | "alpha" | "alphanumeric" | "numeric";
  pattern?: string;
  file_types?: string;
  max_file_size_mb?: number;
  custom_error?: string;
}

export interface FormFieldStyle {
  input_height?: string;
  bg_color?: string;
  text_color?: string;
  border_color?: string;
  border_radius?: string;
}

export interface FormFieldDef {
  field_key: string;
  step_key: string;
  type: FormFieldType;
  label: string;
  name: string;
  placeholder: string;
  default_value: string;
  description: string;
  help_text: string;
  required: boolean;
  visible: boolean;
  disabled: boolean;
  readonly: boolean;
  css_class: string;
  col_span: 12 | 6 | 4 | 3;
  alignment: "left" | "center" | "right";
  sort_order: number;
  validation: FormFieldValidation;
  options: FormFieldOption[];
  style: FormFieldStyle;
  conditions: FormFieldConditions;
  html_content: string;
}

export interface FormStepDef {
  step_key: string;
  title: string;
  description: string;
  sort_order: number;
  conditions: FormFieldConditions;
}

export interface FormSettingsDef {
  success_message: string;
  redirect_url: string;
  submit_text: string;
  loading_text: string;
  duplicate_protection: boolean;
  honeypot_enabled: boolean;
  captcha_enabled: boolean;
  expires_at: string;
  submission_limit: number;
  ajax_submit: boolean;
  save_partial: boolean;
}

export interface FormStylingDef {
  formWidth: string;
  backgroundColor: string;
  padding: string;
  borderColor: string;
  borderWidth: string;
  borderRadius: string;
  fontSize: string;
  fontWeight: string;
  fieldSpacing: string;
  inputHeight: string;
  inputBorderColor: string;
  inputBorderWidth: string;
  inputBorderRadius: string;
  inputBgColor: string;
  inputTextColor: string;
  labelPosition: "top" | "left";
  buttonBg: string;
  buttonTextColor: string;
  buttonSize: "sm" | "md" | "lg";
  buttonAlignment: "left" | "center" | "right";
  buttonRadius: string;
}

export interface FormNotificationsDef {
  admin_enabled: boolean;
  admin_emails: string;
  admin_subject: string;
  admin_message: string;
  user_enabled: boolean;
  user_delivery_enabled?: boolean;
  user_email_field: string;
  user_subject: string;
  user_message: string;
  reply_to: string;
}

export interface FormFullRecord {
  id: number;
  form_uid: string;
  name: string;
  slug: string;
  description: string;
  status: "published" | "draft";
  settings: FormSettingsDef;
  styling: FormStylingDef;
  notifications: FormNotificationsDef;
  steps: FormStepDef[];
  fields: FormFieldDef[];
  submission_count?: number;
  created_at: string;
  updated_at: string;
}

export interface FormCatalogItem {
  type: FormFieldType;
  label: string;
  category: FormFieldCategory;
  defaultLabel: string;
  defaultPlaceholder?: string;
  hasOptions?: boolean;
  isLayout?: boolean;
}

export const FORM_FIELD_CATALOG: FormCatalogItem[] = [
  { type: "recaptcha", label: "reCAPTCHA", category: "security", defaultLabel: "Security verification", isLayout: true },
  // Basic Fields
  { type: "text", label: "Text", category: "basic", defaultLabel: "Text Field", defaultPlaceholder: "Enter text..." },
  { type: "textarea", label: "Textarea", category: "basic", defaultLabel: "Long Answer", defaultPlaceholder: "Write details..." },
  { type: "email", label: "Email", category: "basic", defaultLabel: "Email Address", defaultPlaceholder: "name@example.com" },
  { type: "number", label: "Number", category: "basic", defaultLabel: "Number", defaultPlaceholder: "0" },
  { type: "phone", label: "Phone", category: "basic", defaultLabel: "Phone Number", defaultPlaceholder: "+1 (555) 000-0000" },
  { type: "url", label: "URL", category: "basic", defaultLabel: "Website URL", defaultPlaceholder: "https://example.com" },
  { type: "hidden", label: "Hidden Field", category: "basic", defaultLabel: "Hidden Value" },

  // Choice Fields
  { type: "select", label: "Select Dropdown", category: "choice", defaultLabel: "Select Option", defaultPlaceholder: "Choose...", hasOptions: true },
  { type: "multiselect", label: "Multi-Select", category: "choice", defaultLabel: "Multiple Choice", hasOptions: true },
  { type: "radio", label: "Radio Buttons", category: "choice", defaultLabel: "Choose One", hasOptions: true },
  { type: "checkbox", label: "Checkboxes", category: "choice", defaultLabel: "Select All That Apply", hasOptions: true },
  { type: "toggle", label: "Toggle Switch", category: "choice", defaultLabel: "Enable Option" },
  { type: "yesno", label: "Yes / No", category: "choice", defaultLabel: "Yes or No?" },

  // Advanced Fields
  { type: "date", label: "Date Picker", category: "advanced", defaultLabel: "Date" },
  { type: "time", label: "Time Picker", category: "advanced", defaultLabel: "Time" },
  { type: "datetime", label: "Date & Time", category: "advanced", defaultLabel: "Date & Time" },
  { type: "file", label: "File Upload", category: "advanced", defaultLabel: "Upload File" },
  { type: "multifile", label: "Multiple File Upload", category: "advanced", defaultLabel: "Upload Files" },
  { type: "image", label: "Image Upload", category: "advanced", defaultLabel: "Upload Image" },
  { type: "signature", label: "Signature", category: "advanced", defaultLabel: "Signature" },
  { type: "color", label: "Color Picker", category: "advanced", defaultLabel: "Pick a Color" },
  { type: "range", label: "Range Slider", category: "advanced", defaultLabel: "Range Value" },
  { type: "rating", label: "Rating", category: "advanced", defaultLabel: "Rate Experience" },
  { type: "html", label: "HTML Content", category: "advanced", defaultLabel: "Custom HTML", isLayout: true },
  { type: "heading", label: "Section Heading", category: "advanced", defaultLabel: "Section Title", isLayout: true },
  { type: "paragraph", label: "Description / Paragraph", category: "advanced", defaultLabel: "Information", isLayout: true },
  { type: "divider", label: "Divider", category: "advanced", defaultLabel: "Divider", isLayout: true },
  { type: "pagebreak", label: "Page Break", category: "advanced", defaultLabel: "Next Step", isLayout: true },

  // Special Fields
  { type: "name", label: "Name", category: "special", defaultLabel: "Name", defaultPlaceholder: "Your name" },
  { type: "first_name", label: "First Name", category: "special", defaultLabel: "First Name", defaultPlaceholder: "John" },
  { type: "last_name", label: "Last Name", category: "special", defaultLabel: "Last Name", defaultPlaceholder: "Doe" },
  { type: "full_name", label: "Full Name", category: "special", defaultLabel: "Full Name", defaultPlaceholder: "John Doe" },
  { type: "address", label: "Address", category: "special", defaultLabel: "Street Address", defaultPlaceholder: "123 Main St" },
  { type: "country", label: "Country", category: "special", defaultLabel: "Country", defaultPlaceholder: "United States" },
  { type: "state", label: "State / Province", category: "special", defaultLabel: "State / Province", defaultPlaceholder: "California" },
  { type: "city", label: "City", category: "special", defaultLabel: "City", defaultPlaceholder: "San Francisco" },
  { type: "zip", label: "ZIP / Postal Code", category: "special", defaultLabel: "ZIP / Postal Code", defaultPlaceholder: "94107" },
  { type: "website", label: "Website", category: "special", defaultLabel: "Website", defaultPlaceholder: "https://example.com" },
  { type: "currency", label: "Currency", category: "special", defaultLabel: "Amount ($)", defaultPlaceholder: "0.00" },
  { type: "consent", label: "Consent / Privacy", category: "special", defaultLabel: "I agree to the privacy policy and terms." }
];

export const DEFAULT_FORM_SETTINGS: FormSettingsDef = {
  success_message: "Thank you! Your submission has been received.",
  redirect_url: "",
  submit_text: "Submit Form",
  loading_text: "Submitting...",
  duplicate_protection: false,
  honeypot_enabled: true,
  captcha_enabled: false,
  expires_at: "",
  submission_limit: 0,
  ajax_submit: true,
  save_partial: true
};

export const DEFAULT_FORM_STYLING: FormStylingDef = {
  formWidth: "100%",
  backgroundColor: "#ffffff",
  padding: "24px",
  borderColor: "#e2e6f3",
  borderWidth: "1px",
  borderRadius: "10px",
  fontSize: "14px",
  fontWeight: "400",
  fieldSpacing: "16px",
  inputHeight: "40px",
  inputBorderColor: "#d6dcec",
  inputBorderWidth: "1px",
  inputBorderRadius: "8px",
  inputBgColor: "#ffffff",
  inputTextColor: "#141831",
  labelPosition: "top",
  buttonBg: "#2d2be8",
  buttonTextColor: "#ffffff",
  buttonSize: "md",
  buttonAlignment: "left",
  buttonRadius: "8px"
};

export const DEFAULT_FORM_NOTIFICATIONS: FormNotificationsDef = {
  admin_enabled: true,
  admin_emails: "",
  admin_subject: "New form submission",
  admin_message: "A new submission was received.",
  user_enabled: false,
  user_delivery_enabled: false,
  user_email_field: "email",
  user_subject: "Thanks for your submission",
  user_message: "We received your submission and will get back to you shortly.",
  reply_to: ""
};

export const CHOICE_FIELD_TYPES = new Set<FormFieldType>(["select", "multiselect", "radio", "checkbox"]);
export const LAYOUT_FIELD_TYPES = new Set<FormFieldType>(["html", "heading", "paragraph", "divider", "pagebreak", "recaptcha"]);

export function createFieldFromCatalog(
  item: FormCatalogItem,
  stepKey: string,
  sortOrder: number
): FormFieldDef {
  const uid = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const baseName = `${item.type}_${uid}`.replace(/[^a-z0-9_]/gi, "_").toLowerCase();
  return {
    field_key: `fld_${uid}`,
    step_key: stepKey,
    type: item.type,
    label: item.defaultLabel,
    name: baseName,
    placeholder: item.defaultPlaceholder ?? "",
    default_value: item.type === "color" ? "#2d2be8" : item.type === "range" ? "50" : "",
    description: "",
    help_text: "",
    required: item.type === "recaptcha",
    visible: true,
    disabled: false,
    readonly: false,
    css_class: "",
    col_span: 12,
    alignment: "left",
    sort_order: sortOrder,
    validation: item.type === "range" ? { min_value: 0, max_value: 100 } : item.type === "rating" ? { max_value: 5 } : {},
    options: item.hasOptions
      ? [
          { label: "Option 1", value: "option_1" },
          { label: "Option 2", value: "option_2" }
        ]
      : [],
    style: {},
    conditions: { enabled: false, logic: "AND", action: "show", rules: [] },
    html_content: item.type === "html" ? "<p>Custom HTML block</p>" : ""
  };
}

function normalizeValueForCompare(val: unknown): string {
  if (val === undefined || val === null) return "";
  if (Array.isArray(val)) return val.join(", ");
  if (typeof val === "boolean") return val ? "yes" : "no";
  return String(val).trim();
}

export function evaluateConditions(
  conditions: FormFieldConditions | undefined,
  valuesByName: Record<string, unknown>,
  fieldsByKey: Map<string, FormFieldDef>
): boolean {
  if (!conditions?.enabled || !conditions.rules || conditions.rules.length === 0) {
    return true;
  }
  const results = conditions.rules.map((rule) => {
    const targetField = fieldsByKey.get(rule.field_key);
    const rawVal = targetField ? valuesByName[targetField.name] : valuesByName[rule.field_key];
    const strVal = normalizeValueForCompare(rawVal).toLowerCase();
    const expected = (rule.value ?? "").trim().toLowerCase();

    switch (rule.operator) {
      case "equals":
        return strVal === expected;
      case "not_equals":
        return strVal !== expected;
      case "contains":
        return strVal.includes(expected);
      case "not_empty":
        return strVal.length > 0;
      case "empty":
        return strVal.length === 0;
      case "gt":
        return Number(strVal) > Number(expected);
      case "lt":
        return Number(strVal) < Number(expected);
      default:
        return true;
    }
  });

  return conditions.logic === "OR" ? results.some(Boolean) : results.every(Boolean);
}

export function isFieldVisible(
  field: FormFieldDef,
  valuesByName: Record<string, unknown>,
  fieldsByKey: Map<string, FormFieldDef>
): boolean {
  if (!field.visible) return false;
  if (!field.conditions?.enabled || !field.conditions.rules?.length) return true;
  const matched = evaluateConditions(field.conditions, valuesByName, fieldsByKey);
  if (field.conditions.action === "hide") return !matched;
  if (field.conditions.action === "show") return matched;
  return true;
}

export function isFieldConditionallyRequired(
  field: FormFieldDef,
  valuesByName: Record<string, unknown>,
  fieldsByKey: Map<string, FormFieldDef>
): boolean {
  if (field.required) return true;
  if (field.conditions?.enabled && field.conditions.action === "require" && field.conditions.rules?.length) {
    return evaluateConditions(field.conditions, valuesByName, fieldsByKey);
  }
  return false;
}

export function isStepVisible(
  step: FormStepDef,
  valuesByName: Record<string, unknown>,
  fieldsByKey: Map<string, FormFieldDef>
): boolean {
  if (!step.conditions?.enabled || !step.conditions.rules?.length) return true;
  const matched = evaluateConditions(step.conditions, valuesByName, fieldsByKey);
  return step.conditions.action === "hide" ? !matched : matched;
}

export function validateFieldValue(
  field: FormFieldDef,
  rawValue: unknown,
  valuesByName: Record<string, unknown>,
  fieldsByKey: Map<string, FormFieldDef>
): string | null {
  if (LAYOUT_FIELD_TYPES.has(field.type) || field.type === "hidden") return null;
  if (field.type === "password") return field.required ? "Password fields cannot collect submissions. Contact the form owner." : null;
  if (!isFieldVisible(field, valuesByName, fieldsByKey)) return null;

  const isReq = isFieldConditionallyRequired(field, valuesByName, fieldsByKey);
  if (field.disabled) return null;
  const result = validateSubmittedValue(field, rawValue, isReq);
  if (!result.ok) return result.error;
  const v = field.validation ?? {};
  const customErr = v.custom_error?.trim();

  if (field.type === "consent" || field.type === "toggle") {
    const checked = rawValue === true || rawValue === "true" || rawValue === "yes" || rawValue === "1";
    if (isReq && !checked) return customErr || `${field.label || "This field"} is required.`;
    return null;
  }

  if (Array.isArray(rawValue)) {
    if (isReq && rawValue.length === 0) return customErr || `${field.label || "This field"} is required.`;
    return null;
  }

  const str = rawValue === undefined || rawValue === null ? "" : String(rawValue).trim();
  if (isReq && !str) {
    return customErr || `${field.label || "This field"} is required.`;
  }
  if (!str) return null;

  if (v.min_length && str.length < v.min_length) {
    return customErr || `${field.label} must be at least ${v.min_length} characters.`;
  }
  if (v.max_length && str.length > v.max_length) {
    return customErr || `${field.label} must be at most ${v.max_length} characters.`;
  }

  if (field.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str)) {
    return customErr || "Please enter a valid email address.";
  }
  if ((field.type === "url" || field.type === "website") && !/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(str)) {
    return customErr || "Please enter a valid URL starting with http:// or https://.";
  }
  if (field.type === "phone" && !/^[+\d\s().-]{6,24}$/.test(str)) {
    return customErr || "Please enter a valid phone number.";
  }
  if (field.type === "number" || field.type === "currency" || field.type === "range" || field.type === "rating") {
    const num = Number(str);
    if (Number.isNaN(num)) return customErr || `${field.label} must be a valid number.`;
    if (v.min_value !== undefined && num < v.min_value) {
      return customErr || `${field.label} must be at least ${v.min_value}.`;
    }
    if (v.max_value !== undefined && num > v.max_value) {
      return customErr || `${field.label} must be at most ${v.max_value}.`;
    }
  }

  if (v.allowed_chars === "alpha" && !/^[a-zA-Z\s]+$/.test(str)) {
    return customErr || `${field.label} may only contain letters.`;
  }
  if (v.allowed_chars === "alphanumeric" && !/^[a-zA-Z0-9\s]+$/.test(str)) {
    return customErr || `${field.label} may only contain letters and numbers.`;
  }
  if (v.allowed_chars === "numeric" && !/^[0-9]+$/.test(str)) {
    return customErr || `${field.label} may only contain digits.`;
  }



  return null;
}
