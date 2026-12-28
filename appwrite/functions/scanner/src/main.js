import { Client, TablesDB, ID, Query } from "node-appwrite";
import { createHash } from "node:crypto";
import { calculateInformedScore } from "./scoring.js";

const endpoint=process.env.APPWRITE_FUNCTION_API_ENDPOINT||process.env.APPWRITE_ENDPOINT||"https://fra.cloud.appwrite.io/v1";
const projectId=process.env.APPWRITE_FUNCTION_PROJECT_ID||process.env.APPWRITE_PROJECT_ID;
const functionJwt=process.env.APPWRITE_FUNCTION_JWT;
const apiKey=process.env.APPWRITE_API_KEY||process.env.APPWRITE_FUNCTION_API_KEY;
const databaseId=process.env.APPWRITE_DATABASE_ID||"polymarket_radar";
const categoriesDefault=["politics","geopolitics","tech","economy"];
const maxMarkets=Number(process.env.SCAN_MARKET_LIMIT||20);
const maxTradesPerMarket=Number(process.env.SCAN_TRADES_PER_MARKET||25);
const windowMs=Number(process.env.SCAN_WINDOW_HOURS||24)*3600000;
const MAX_HISTORY_PAGES=40, HISTORY_PAGE_SIZE=1000, DAY_MS=86400000, WINDOW_MS=30*60*1000;
const MODEL_VERSION="informed-buy-v1", MIN_ALERT_USD=1000, DISPLAY_SCORE_MIN=50;
if(!projectId||(!functionJwt&&!apiKey))throw new Error("Missing Appwrite function credentials.");
const client=new Client().setEndpoint(endpoint).setProject(projectId);
if(functionJwt)client.setJWT(functionJwt);else client.setKey(apiKey);
const db=new TablesDB(client);
const now=()=>new Date().toISOString();
const hash=value=>createHash("sha256").update(String(value)).digest("hex").slice(0,32);
const parseArray=value=>{try{const x=JSON.parse(value||"[]");return Array.isArray(x)?x:[]}catch{return[]}};
const normalizedOutcome=value=>String(value??"").trim().toLowerCase();
function priceBand(price){if(price<.10)return 0;if(price<.20)return 1;if(price<.40)return 2;if(price<.60)return 3;return -1;}

async function fetchJson(url,tries=3){
  let last;
  for(let i=0;i<tries;i++){
    try{
      const response=await fetch(url,{headers:{accept:"application/json"},signal:AbortSignal.timeout(15000)});
      if(response.status===429||response.status===503||response.status>=500){
        last=new Error("HTTP "+response.status+" for "+url);
        if(i<tries-1){const retry=Number(response.headers.get("retry-after"));await new Promise(r=>setTimeout(r,Number.isFinite(retry)&&retry>0?Math.min(10000,retry*1000):Math.min(5000,500*2**i)));continue;}
      }
      if(!response.ok)throw new Error("HTTP "+response.status+" for "+url);
      return await response.json();
    }catch(error){last=error;if(i<tries-1)await new Promise(r=>setTimeout(r,500*2**i));}
  }
  throw last||new Error("Polymarket request failed");
}
async function getSettings(){
  try{const row=await db.getRow({databaseId,tableId:"app_settings",rowId:"singleton"});const data=row.data??row;return JSON.parse(data.data_json||"{}");}
  catch{return{};}
}
async function upsert(tableId,rowId,data){
  try{return await db.updateRow({databaseId,tableId,rowId,data});}
  catch{return await db.createRow({databaseId,tableId,rowId,data});}
}
async function rowExists(tableId,rowId){try{await db.getRow({databaseId,tableId,rowId});return true;}catch{return false;}}

async function collectMarkets(categories){
  const collected=[],seen=new Set(),errors=[];
  for(const category of categories){
    if(collected.length>=maxMarkets)break;
    try{
      const tag=await fetchJson("https://gamma-api.polymarket.com/tags/slug/"+encodeURIComponent(category));
      if(!tag?.id)continue;
      const batch=await fetchJson("https://gamma-api.polymarket.com/markets?tag_id="+encodeURIComponent(String(tag.id))+"&active=true&closed=false&order=volumeNum&ascending=false&limit=50&offset=0");
      for(const market of batch){
        const condition=String(market.conditionId||"");
        if(!market.id||!condition||seen.has(condition)||market.closed!==false||market.active===false)continue;
        if(market.endDate&&Date.parse(market.endDate)<=Date.now())continue;
        seen.add(condition);collected.push({...market,radarCategory:category});
        if(collected.length>=maxMarkets)break;
      }
    }catch(error){errors.push(category+": "+(error?.message||String(error)));}
  }
  return{markets:collected,errors};
}
async function ingestMarket(market){
  const rowId=String(market.id),liquidity=Number(market.liquidityNum??market.liquidity),volume=Number(market.volumeNum??market.volume);
  await upsert("markets",rowId,{
    condition_id:String(market.conditionId),slug:String(market.slug||rowId),question:String(market.question||"Untitled market"),
    url:String(market.url||"https://polymarket.com/market/"+market.slug),category:market.radarCategory,end_date:market.endDate||null,
    liquidity:Number.isFinite(liquidity)?liquidity:null,volume:Number.isFinite(volume)?volume:null,closed:Boolean(market.closed),
    accepting_orders:Boolean(market.acceptingOrders),outcomes_json:JSON.stringify(parseArray(market.outcomes)),
    outcome_prices_json:JSON.stringify(parseArray(market.outcomePrices).map(Number)),updated_at:now()
  });
}
async function upsertCandidate(trade,tradeId,marketId){
  const bucket=Math.floor(Date.parse(trade.traded_at)/WINDOW_MS);
  const dedupe=hash([trade.wallet,trade.condition_id,normalizedOutcome(trade.outcome),bucket].join("|"));
  const rowId=dedupe;
  let previousRaw=null;
  try{previousRaw=await db.getRow({databaseId,tableId:"informed_buy_candidate_queue",rowId});}catch{}
  const previous=previousRaw?.data??previousRaw;
  const old=previous?JSON.parse(previous.candidate_json||"{}"):{};
  const oldIds=old.trade_ids||[];
  if(previous?.status==="done"&&oldIds.includes(tradeId))return;
  const ids=[...new Set([...oldIds,tradeId])];
  const trades=[];
  for(const id of ids){
    try{const raw=await db.getRow({databaseId,tableId:"trades",rowId:id});trades.push(raw.data??raw);}
    catch{}
  }
  if(trades.length!==ids.length)throw new Error("Candidate source trades incomplete: "+trades.length+"/"+ids.length);
  const total=trades.reduce((sum,t)=>sum+Number(t.usd_amount),0);
  const weighted=total>0?trades.reduce((sum,t)=>sum+Number(t.price)*Number(t.usd_amount),0)/total:null;
  const ordered=[...trades].sort((a,b)=>Date.parse(a.traded_at)-Date.parse(b.traded_at));
  const candidate={
    dedupe_key:dedupe,wallet:trade.wallet,market_id:marketId,condition_id:trade.condition_id,
    alert_type:ids.length>1?"grouped":"single",outcome:trade.outcome,trade_ids:ids,
    total_usd:Math.round(total*100)/100,price_min:Math.min(...trades.map(t=>Number(t.price))),
    price_avg:weighted,first_trade_at:ordered[0].traded_at,last_trade_at:ordered[ordered.length-1].traded_at
  };
  const data={
    dedupe_key:dedupe,candidate_json:JSON.stringify(candidate),status:"pending",
    attempts:Number(previous?.attempts)||0,next_attempt_at:now(),last_error:null,
    created_at:previous?.created_at||now(),updated_at:now()
  };
  await upsert("informed_buy_candidate_queue",rowId,data);
}
async function ingestTrades(market,settings,counts){
  const url="https://data-api.polymarket.com/v2/trades?condition="+encodeURIComponent(String(market.conditionId))+"&limit=100&taker_only=true";
  const payload=await fetchJson(url),rows=Array.isArray(payload.data)?payload.data:Array.isArray(payload)?payload:[];
  counts.tradesFetched+=rows.length;
  const cutoff=Date.now()-windowMs;
  for(const trade of rows.slice(0,maxTradesPerMarket)){
    const timestamp=Number(trade.timestamp),wallet=String(trade.proxy_wallet||"").toLowerCase(),tx=String(trade.transaction_hash||"");
    const condition=String(trade.condition_id||market.conditionId),price=Number(trade.price),size=Number(trade.size);
    if(!wallet||!tx||!Number.isFinite(timestamp)||timestamp*1000<cutoff||!Number.isFinite(price)||!Number.isFinite(size)||price<=0||size<=0)continue;
    const side=String(trade.side||"").toUpperCase()==="BUY"?"BUY":"SELL";
    const tradeId=hash([tx,wallet,trade.token_id||"",side,size,price,timestamp].join("|"));
    if(await rowExists("trades",tradeId))continue;
    const usd=Math.round(price*size*100)/100,tradedAt=new Date(timestamp*1000).toISOString();
    let walletRow=null;try{walletRow=await db.getRow({databaseId,tableId:"wallets",rowId:hash(wallet)});}catch{}
    const walletData=walletRow?.data??walletRow;
    const firstSeen=walletData?.first_seen_at&&Date.parse(walletData.first_seen_at)<Date.parse(tradedAt)?walletData.first_seen_at:tradedAt;
    await upsert("wallets",hash(wallet),{address:wallet,pseudonym:trade.pseudonym||trade.name||null,first_seen_at:firstSeen,first_platform_activity_at:firstSeen,updated_at:now()});
    await db.createRow({databaseId,tableId:"trades",rowId:tradeId,data:{
      trade_id:tradeId,transaction_hash:tx,wallet,pseudonym:trade.pseudonym||trade.name||null,market_id:String(market.id),
      condition_id:condition,token_id:trade.token_id?String(trade.token_id):null,side,outcome:trade.outcome?String(trade.outcome):null,
      price,size,usd_amount:usd,traded_at:tradedAt,created_at:now()
    }});
    counts.tradesNew++;
    if(side==="BUY"&&usd>=Number(settings.min_usd??500)&&price<=Number(settings.max_price??.2)){
      await upsertCandidate({wallet,condition_id:condition,outcome:trade.outcome?String(trade.outcome):null,traded_at:tradedAt,price,usd_amount:usd},tradeId,String(market.id));
      counts.candidatesEnqueued++;
    }
  }
}

function parseHistoryTrade(row){
  const wallet=String(row?.proxy_wallet??row?.wallet??"").toLowerCase(),condition=String(row?.condition_id??row?.conditionId??"");
  const tx=String(row?.transaction_hash??""),timestamp=Number(row?.timestamp),price=Number(row?.price),size=Number(row?.size),side=String(row?.side??"").toUpperCase();
  if(!wallet||!condition||!tx||!Number.isFinite(timestamp)||!Number.isFinite(price)||!Number.isFinite(size)||price<=0||size<=0||(side!=="BUY"&&side!=="SELL"))return null;
  return{trade_id:"",transaction_hash:tx,wallet,side,condition_id:condition,outcome:row?.outcome==null?null:String(row.outcome),price,size,usd_amount:Math.round(price*size*100)/100,traded_at:new Date(timestamp*1000).toISOString(),timestamp};
}
async function fetchTradeHistory(params,stopBeforeMs){
  const trades=[],seen=new Set();let cursor;
  for(let page=0;page<MAX_HISTORY_PAGES;page++){
    const query=new URLSearchParams({...params,limit:String(HISTORY_PAGE_SIZE)});if(cursor)query.set("cursor",cursor);
    let payload;try{payload=await fetchJson("https://data-api.polymarket.com/v2/trades?"+query);}catch(error){return{trades,complete:false,error:error.message};}
    const rows=Array.isArray(payload?.data)?payload.data:[];
    let oldest=Number.POSITIVE_INFINITY;
    for(const row of rows){
      const parsed=parseHistoryTrade(row);if(!parsed)continue;
      oldest=Math.min(oldest,parsed.timestamp*1000);
      const tokenId=row?.token_id??"",unique=[parsed.transaction_hash,parsed.wallet,tokenId,row?.side,row.size,row.price,parsed.timestamp,parsed.outcome??""].join("|");
      if(seen.has(unique))continue;seen.add(unique);trades.push(parsed);
    }
    if(stopBeforeMs!=null&&oldest<stopBeforeMs)return{trades,complete:true};
    const hasMore=payload?.pagination?.has_more===true,next=payload?.pagination?.next_cursor;
    if(!hasMore)return{trades,complete:true};
    if(typeof next!=="string"||!next||next===cursor)return{trades,complete:false,error:"Polymarket pagination cursor missing or repeated"};
    cursor=next;
  }
  return{trades,complete:false,error:"Polymarket history exceeded "+MAX_HISTORY_PAGES+" pages"};
}
function getUserHistory(wallet,cache){
  const key=wallet.toLowerCase();
  if(!cache.users.has(key)){
    cache.users.set(key,fetchTradeHistory({user:key,start:"1",end:String(Math.floor(Date.now()/1000)),taker_only:"false",filter_type:"CASH",filter_amount:"0"}));
  }
  return cache.users.get(key);
}
function getMarketHistory(condition,eventTimeMs,cache){
  const key=condition.toLowerCase()+":"+Math.floor(eventTimeMs/1000);
  if(!cache.markets.has(key)){
    cache.markets.set(key,fetchTradeHistory({condition,side:"BUY",taker_only:"false",filter_type:"CASH",filter_amount:"0"},eventTimeMs-30*DAY_MS));
  }
  return cache.markets.get(key);
}
async function scoreCandidate(candidate,localTrades,cache){
  const eventTime=Date.parse(candidate.first_trade_at),[marketHistory,userHistory]=await Promise.all([
    getMarketHistory(candidate.condition_id,eventTime,cache),getUserHistory(candidate.wallet,cache)
  ]);
  const eventEpoch=Math.floor(eventTime/1000),effectiveTotalUsd=Number(candidate.total_usd);
  const expected=new Set(candidate.trade_ids||[]),exact=localTrades.filter(t=>expected.has(t.trade_id));
  const complete=expected.size>0&&exact.length===expected.size;
  const exactTotal=exact.reduce((s,t)=>s+Number(t.usd_amount),0);
  const exactPrice=exactTotal>0?exact.reduce((s,t)=>s+Number(t.price)*Number(t.usd_amount),0)/exactTotal:null;
  const price=complete?exactPrice:candidate.price_avg;
  let accountAgeDays=null;
  if(userHistory.complete&&userHistory.trades.length){
    const first=userHistory.trades.reduce((min,t)=>Math.min(min,t.timestamp),Number.POSITIVE_INFINITY);
    const age=(Date.now()/1000-first)/86400;if(Number.isFinite(age)&&age>=0)accountAgeDays=age;
  }
  let concentrationRatio=null;
  if(userHistory.complete){
    let all=0,target=0;const outcome=normalizedOutcome(candidate.outcome);
    for(const t of userHistory.trades){if(t.side!=="BUY"||t.timestamp>=eventEpoch)continue;all+=t.usd_amount;if(t.condition_id===candidate.condition_id&&normalizedOutcome(t.outcome)===outcome)target+=t.usd_amount;}
    if(all+effectiveTotalUsd>0)concentrationRatio=(target+effectiveTotalUsd)/(all+effectiveTotalUsd);
  }
  let comparableAmounts=null;const band=price==null?-1:priceBand(price);
  if(marketHistory.complete&&band>=0){
    const prior=marketHistory.trades.filter(t=>t.side==="BUY"&&t.timestamp*1000<eventTime&&priceBand(t.price)===band);
    const seven=prior.filter(t=>t.timestamp*1000>=eventTime-7*DAY_MS),thirty=prior.filter(t=>t.timestamp*1000>=eventTime-30*DAY_MS);
    if(seven.length>=100)comparableAmounts=seven.map(t=>t.usd_amount);else if(thirty.length>=100)comparableAmounts=thirty.map(t=>t.usd_amount);
  }
  let simultaneousOtherWallets=null,historicalSimultaneityCounts=null;
  if(marketHistory.complete){
    const outcome=normalizedOutcome(candidate.outcome),targetWallet=candidate.wallet.toLowerCase();
    const comparable=marketHistory.trades.filter(t=>t.side==="BUY"&&normalizedOutcome(t.outcome)===outcome&&t.wallet!==targetWallet);
    const current=new Map(),baseline=new Map();
    const baselineStart=Math.floor((eventTime-30*DAY_MS)/WINDOW_MS)*WINDOW_MS;
    const lastWindowStart=Math.floor((eventTime-WINDOW_MS)/WINDOW_MS)*WINDOW_MS-WINDOW_MS;
    const baselineEnd=lastWindowStart+WINDOW_MS;
    for(const t of comparable){
      const time=t.timestamp*1000;
      if(time>=eventTime-WINDOW_MS&&time<eventTime)current.set(t.wallet,(current.get(t.wallet)||0)+t.usd_amount);
      if(time>=baselineStart&&time<baselineEnd){
        const start=Math.floor(time/WINDOW_MS)*WINDOW_MS;
        if(!baseline.has(start))baseline.set(start,new Map());
        const totals=baseline.get(start);totals.set(t.wallet,(totals.get(t.wallet)||0)+t.usd_amount);
      }
    }
    const qualifying=totals=>[...(totals?.values()||[])].filter(total=>total>=1000).length;
    simultaneousOtherWallets=qualifying(current);
    const counts=[];for(let start=baselineStart;start<=lastWindowStart;start+=WINDOW_MS)counts.push(qualifying(baseline.get(start)));
    historicalSimultaneityCounts=counts.length>=100?counts:null;
  }
  const scored=calculateInformedScore({totalUsd:effectiveTotalUsd,price,accountAgeDays,concentrationRatio,comparableAmounts,simultaneousOtherWallets,historicalSimultaneityCounts});
  return{...scored,confidence:scored.coverage>=90?"high":scored.coverage>=60?"medium":"low",historyComplete:{user:userHistory.complete,market:marketHistory.complete},historyErrors:[userHistory.error,marketHistory.error].filter(Boolean)};
}
async function backfillCandidates(settings,counts){
  const checkpointId="candidate_backfill_v1";
  if(await rowExists("checkpoints",checkpointId))return;
  const result=await db.listRows({databaseId,tableId:"trades",queries:[
    Query.equal("side","BUY"),Query.greaterThanEqual("usd_amount",Number(settings.min_usd??500)),
    Query.orderDesc("traded_at"),Query.limit(1000)
  ]});
  for(const raw of result.rows){
    const trade=raw.data??raw;
    if(Number(trade.price)>Number(settings.max_price??0.2))continue;
    await upsertCandidate(trade,trade.trade_id,trade.market_id);
    counts.candidatesEnqueued++;
  }
  await db.createRow({databaseId,tableId:"checkpoints",rowId:checkpointId,data:{value:1,updated_at:now()}});
}

async function processQueue(limit=1){
  const queued=await db.listRows({databaseId,tableId:"informed_buy_candidate_queue",queries:[
    Query.equal("status","pending"),Query.lessThanEqual("next_attempt_at",now()),Query.orderAsc("created_at"),Query.limit(limit)
  ]});
  const cache={users:new Map(),markets:new Map()};
  let saved=0,completed=0,pending=0;
  for(const raw of queued.rows){
    const row=raw.data??raw,rowId=raw.$id;
    try{
      const candidate=JSON.parse(row.candidate_json||"{}");
      if(!candidate.wallet||!candidate.condition_id||!candidate.first_trade_at)throw new Error("Incomplete candidate");
      if(Number(candidate.total_usd)<MIN_ALERT_USD){
        await db.updateRow({databaseId,tableId:"informed_buy_candidate_queue",rowId,data:{status:"done",updated_at:now(),last_error:null}});
        completed++;continue;
      }
      const localTrades=[];
      for(const id of candidate.trade_ids||[]){
        try{const rawTrade=await db.getRow({databaseId,tableId:"trades",rowId:id});localTrades.push(rawTrade.data??rawTrade);}
        catch{}
      }
      if(localTrades.length!==(candidate.trade_ids||[]).length)throw new Error("Candidate source trades incomplete");
      const result=await scoreCandidate(candidate,localTrades,cache);
      if(result.coverage===0){
        await db.updateRow({databaseId,tableId:"informed_buy_candidate_queue",rowId,data:{
          attempts:Number(row.attempts||0)+1,next_attempt_at:new Date(Date.now()+6*3600000).toISOString(),
          last_error:"Score coverage is zero: "+result.historyErrors.join("; "),updated_at:now()
        }});
        pending++;continue;
      }
      if(result.score>=DISPLAY_SCORE_MIN){
        const alertId=hash(candidate.dedupe_key);
        const data={
          dedupe_key:candidate.dedupe_key,wallet:candidate.wallet,market_id:candidate.market_id,condition_id:candidate.condition_id,
          alert_type:candidate.alert_type,score:result.score,coverage:result.coverage,model_version:MODEL_VERSION,confidence:result.confidence,
          factors_json:JSON.stringify(result.factors),missing_data_json:JSON.stringify(result.missing),trade_ids_json:JSON.stringify(candidate.trade_ids),
          total_usd:Number(candidate.total_usd),price_min:candidate.price_min,price_avg:candidate.price_avg,outcome:candidate.outcome,
          first_trade_at:candidate.first_trade_at,last_trade_at:candidate.last_trade_at,conditions_json:JSON.stringify(result.conditions),
          scored_at:now(),source_system:"scanner_informed_buy",scoring_attempts:0,score_last_attempt_at:now(),
          score_retry_after:null,score_last_error:null,created_at:now(),updated_at:now()
        };
        await upsert("alerts",alertId,data);saved++;
      }
      await db.updateRow({databaseId,tableId:"informed_buy_candidate_queue",rowId,data:{status:"done",updated_at:now(),last_error:null}});
      completed++;
    }catch(error){
      await db.updateRow({databaseId,tableId:"informed_buy_candidate_queue",rowId,data:{
        attempts:Number(row.attempts||0)+1,next_attempt_at:new Date(Date.now()+6*3600000).toISOString(),
        last_error:String(error?.message||error).slice(0,1000),updated_at:now()
      }});
      pending++;
    }
  }
  return{processed:queued.rows.length,saved,completed,pending};
}

export default async ({req,res,log,error})=>{
  const started=now(),scanId=ID.unique();
  const counts={marketsScanned:0,tradesFetched:0,tradesNew:0,candidatesEnqueued:0,alertsCreated:0};
  const errors=[];
  try{
    const settings=await getSettings(),categories=Array.isArray(settings.categories)&&settings.categories.length?settings.categories:categoriesDefault;
    const discovered=await collectMarkets(categories);errors.push(...discovered.errors);
    for(const market of discovered.markets){
      try{await ingestMarket(market);counts.marketsScanned++;await ingestTrades(market,settings,counts);}
      catch(e){errors.push("Market "+market.id+": "+(e?.message||String(e)));}
    }
    await backfillCandidates(settings,counts);
    const scored=await processQueue(Number(process.env.SCAN_SCORE_QUEUE_LIMIT||1));
    counts.alertsCreated=scored.saved;
    await db.createRow({databaseId,tableId:"scans",rowId:scanId,data:{
      started_at:started,finished_at:now(),status:errors.length?"partial":"success",
      markets_scanned:counts.marketsScanned,trades_fetched:counts.tradesFetched,trades_new:counts.tradesNew,
      alerts_created:counts.alertsCreated,errors_json:JSON.stringify(errors.slice(0,100)),
      details_json:JSON.stringify({categories,maxMarkets,maxTradesPerMarket,queue:scored})
    }});
    log("Polymarket Radar scan complete: "+JSON.stringify({...counts,queue:scored}));
    return res.json({ok:true,scanId,...counts,queue:scored,errors:errors.slice(0,20)});
  }catch(e){
    error(e?.stack||e);
    try{await db.createRow({databaseId,tableId:"scans",rowId:scanId,data:{started_at:started,finished_at:now(),status:"failed",markets_scanned:counts.marketsScanned,trades_fetched:counts.tradesFetched,trades_new:counts.tradesNew,alerts_created:counts.alertsCreated,errors_json:JSON.stringify([e?.message||String(e)]),details_json:"{}"}});}catch{}
    return res.json({ok:false,error:e?.message||String(e)},500);
  }
};
