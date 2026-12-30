export const metricNames = ["CLS","FCP","INP","LCP","TTFB"] as const;
export type MetricName = (typeof metricNames)[number];
export type Vital = { name:MetricName; value:number };
export function parseVital(input:unknown):Vital|null {
 if (!input || typeof input!=="object" || Array.isArray(input) || Object.keys(input).length!==2 || !("name" in input) || !("value" in input))return null;
 const {name,value}=input;
 if(typeof name!=="string"||!metricNames.some(m=>m===name)||typeof value!=="number"||!Number.isFinite(value)||value<0||value>(name==="CLS"?10:120000))return null;
 return {name:name as MetricName,value};
}
