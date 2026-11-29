import { NextRequest, NextResponse } from "next/server";
import { hasAuthenticatedUser } from "@/lib/api-auth";
import { DATABASE_ID, Query, tablesDB } from "@/lib/appwrite-server";
export const dynamic = "force-dynamic";
export async function GET(request:NextRequest) {
  if (!(await hasAuthenticatedUser(request))) return NextResponse.json({error:"unauthorized"},{status:401});
  try {
    const {rows}=await tablesDB(request.headers.get("x-appwrite-key") || undefined).listRows({databaseId:DATABASE_ID,tableId:"alerts",queries:[Query.greaterThanEqual("score",50),Query.orderDesc("score"),Query.limit(5000)]});
    const data=rows.map((raw:any)=>{const r=raw.data??raw;return {...r,id:raw.$id,factors:JSON.parse(r.factors_json||"[]"),missing_data:JSON.parse(r.missing_data_json||"[]"),trade_ids:JSON.parse(r.trade_ids_json||"[]"),conditions:JSON.parse(r.conditions_json||"[]")};});
    if(request.nextUrl.searchParams.get("format")==="json") return NextResponse.json(data);
    const head=Object.keys(data[0]??{score:""}).join(",");
    const csv=[head,...data.map((row:any)=>Object.values(row).map(value=>'"'+String(value??"").replaceAll('"','""')+'"').join(","))].join("\n");
    return new NextResponse(csv,{headers:{"content-type":"text/csv; charset=utf-8","content-disposition":"attachment; filename=alerts.csv"}});
  } catch(error) { return NextResponse.json({error:error instanceof Error?error.message:"Export impossible."},{status:500}); }
}