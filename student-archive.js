/* TASVIA Academy — Student discontinuation & archive workflow.
   Uses the existing students.active flag so existing attendance/fee logic remains compatible.
   Staff submit requests; admins approve; historical documents are never deleted. */
(function(){
  "use strict";
  const REQUESTS="studentDiscontinuationRequests";
  const REASONS=["Parent request","Relocated","Financial reasons","Joined another school","Course completed","Other"];
  const $=id=>document.getElementById(id);
  const escHtml=v=>String(v==null?"":v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const isAdminUser=()=>typeof isAdmin==="function"&&isAdmin();
  const isStaffUser=()=>typeof isStaff==="function"&&isStaff();
  const stamp=()=>firebase.firestore.FieldValue.serverTimestamp();
  const event=(action,extra)=>Object.assign({action,at:Date.now(),byUid:window.currentUser&&window.currentUser.uid||"",byEmail:window.currentUser&&window.currentUser.email||""},extra||{});
  function ensureReady(){if(!db)throw new Error("Firebase is not connected. Please reconnect and try again.");if(!isStaffUser())throw new Error("Staff access required.");}
  function openRequest(id){
    const s=S.students[id];if(!s)return;
    if(!active(s)){toast("This student is already inactive.");return;}
    const options=REASONS.map(x=>'<option value="'+escHtml(x)+'">'+escHtml(x)+'</option>').join("");
    openSheet("Discontinue student",'<div class="notice"><b>'+escHtml(s.name)+'</b> · '+escHtml(id)+'<br>Parent portal access will be blocked after admin approval. Academic and fee history will be retained.</div>'+
      '<form id="tasviaDiscontinueForm" data-student="'+escHtml(id)+'">'+
      '<label class="f">Discontinuation date<input name="date" type="date" required value="'+today()+'"></label>'+
      '<label class="f">Reason<select name="reason" required>'+options+'</select></label>'+
      '<label class="f">Remarks (optional)<textarea name="remarks" rows="3" maxlength="500" placeholder="Add any useful details"></textarea></label>'+
      '<div class="acts"><button class="btn danger" type="submit">'+(isAdminUser()?"Confirm discontinuation":"Send to admin for approval")+'</button></div></form>');
  }
  async function archiveStudent(id,details,requestId){
    const s=S.students[id];if(!s)throw new Error("Student record not found.");
    const ref=db.doc("students/"+id),batch=db.batch();
    const meta={
      active:false,studentStatus:"discontinued",isArchived:true,
      discontinuedDate:String(details.date||today()),discontinuedReason:String(details.reason||"Other"),
      discontinuationRemarks:String(details.remarks||"").slice(0,500),
      discontinuedAt:stamp(),discontinuedByUid:window.currentUser&&window.currentUser.uid||"",
      discontinuedByEmail:window.currentUser&&window.currentUser.email||"",
      archivedAt:stamp(),archivedBy:window.currentUser&&window.currentUser.email||"admin",
      updatedAt:stamp()
    };
    batch.set(ref,meta,{merge:true});
    batch.set(db.collection("studentStatusHistory").doc(),{
      studentId:id,studentName:s.name||"",...event("discontinued",{date:meta.discontinuedDate,reason:meta.discontinuedReason,remarks:meta.discontinuationRemarks})
    });
    if(s.pcode){
      const code=String(s.pcode).toUpperCase();
      // Parent reads and new notification registrations are denied by Firestore rules.
      // Removing the token root also stops the existing server-side notification poller
      // from discovering this student's nested device subscriptions.
      batch.set(db.doc("parentView/"+code),{studentStatus:"discontinued",accessDisabled:true,accessDisabledAt:stamp()},{merge:true});
      batch.delete(db.doc("parentNotificationTokens/"+code));
    }
    if(requestId){
      batch.set(db.doc(REQUESTS+"/"+requestId),{
        status:"approved",reviewedAt:stamp(),reviewedByEmail:window.currentUser&&window.currentUser.email||"",
        studentStatus:"discontinued"
      },{merge:true});
    }
    await batch.commit();
    S.students[id]=Object.assign({},s,meta);
    if(typeof scheduleRender==="function")scheduleRender();
  }
  async function reactivateStudent(id){
    const s=S.students[id];if(!s)throw new Error("Student record not found.");
    const batch=db.batch();
    batch.set(db.doc("students/"+id),{
      active:true,studentStatus:"active",isArchived:false,
      reactivatedAt:stamp(),reactivatedBy:window.currentUser&&window.currentUser.email||"",
      updatedAt:stamp()
    },{merge:true});
    batch.set(db.collection("studentStatusHistory").doc(),{
      studentId:id,studentName:s.name||"",...event("reactivated",{previousDiscontinuedDate:s.discontinuedDate||""})
    });
    if(s.pcode)batch.set(db.doc("parentView/"+String(s.pcode).toUpperCase()),{
      studentStatus:"active",accessDisabled:false,accessReenabledAt:stamp()
    },{merge:true});
    await batch.commit();
    S.students[id]=Object.assign({},s,{active:true,studentStatus:"active",isArchived:false});
    if(typeof scheduleRender==="function")scheduleRender();
  }
  async function submitRequest(form){
    ensureReady();
    const id=form.dataset.student,s=S.students[id];if(!s||!active(s))throw new Error("Student is no longer active.");
    const fd=new FormData(form),details={date:String(fd.get("date")||""),reason:String(fd.get("reason")||"Other"),remarks:String(fd.get("remarks")||"").trim()};
    if(!/^\d{4}-\d{2}-\d{2}$/.test(details.date))throw new Error("Please select a valid discontinuation date.");
    if(isAdminUser()){
      await archiveStudent(id,details,null);
      toast("Student discontinued and archived. Previous records are preserved.");
    }else{
      await db.collection(REQUESTS).add({
        studentId:id,studentName:s.name||"",className:s.cls||"",...details,status:"pending",
        requestedAt:stamp(),requestedByUid:window.currentUser&&window.currentUser.uid||"",
        requestedByEmail:window.currentUser&&window.currentUser.email||""
      });
      toast("Discontinuation request sent to Admin.");
    }
    closeSheet();
  }
  async function openArchive(){
    ensureReady();
    const rows=Object.entries(S.students||{}).filter(([,s])=>!active(s)).sort((a,b)=>String(b[1].discontinuedDate||"").localeCompare(String(a[1].discontinuedDate||"")));
    let requests=[];
    if(isAdminUser()){
      const snap=await db.collection(REQUESTS).where("status","==","pending").get();
      requests=snap.docs.map(d=>({id:d.id,...d.data()}));
    }
    let html='';
    if(isAdminUser()&&requests.length){
      html+='<h3>Pending staff requests ('+requests.length+')</h3>';
      html+=requests.map(r=>'<div class="card"><b>'+escHtml(r.studentName||r.studentId)+'</b><div class="sub">'+escHtml(r.studentId)+' · '+escHtml(r.reason||"")+' · '+escHtml(r.date||"")+'</div><p class="sub">'+escHtml(r.remarks||"No remarks")+'<br>Requested by: '+escHtml(r.requestedByEmail||"Staff")+'</p><button class="btn danger sm" data-tasvia-approve="'+escHtml(r.id)+'" data-student="'+escHtml(r.studentId)+'">Approve &amp; archive</button></div>').join("");
    }
    html+='<h3 style="margin:16px 0 8px">Archived / discontinued students ('+rows.length+')</h3>';
    html+=rows.length?'<div class="list">'+rows.map(([id,s])=>'<div class="item"><div class="grow"><div class="nm">'+escHtml(s.name||"Student")+'</div><div class="mt">'+escHtml(id)+' · '+escHtml(s.discontinuedReason||"Previously left")+' · '+escHtml(s.discontinuedDate||"Date not recorded")+'</div></div>'+(isAdminUser()?'<button class="btn sm gold" data-tasvia-reactivate="'+escHtml(id)+'">Reactivate</button>':'<span class="tag n">Archived</span>')+'</div>').join("")+'</div>':'<div class="empty">No archived students yet.</div>';
    html+='<p class="sub" style="margin-top:12px">Historical attendance, marks, homework and financial records remain in their original collections.</p>';
    openSheet("Archived students",html);
  }
  document.addEventListener("click",async function(e){
    const action=e.target.closest("[data-tasvia-action],[data-tasvia-open-archive],[data-tasvia-approve],[data-tasvia-reactivate]");
    if(!action)return;
    e.preventDefault();e.stopImmediatePropagation();
    try{
      if(action.hasAttribute("data-tasvia-action"))openRequest(action.getAttribute("data-student"));
      else if(action.hasAttribute("data-tasvia-open-archive"))await openArchive();
      else if(action.hasAttribute("data-tasvia-approve")){
        if(!isAdminUser())throw new Error("Admin approval required.");
        const id=action.getAttribute("data-student"),requestId=action.getAttribute("data-tasvia-approve");
        const req=await db.doc(REQUESTS+"/"+requestId).get();if(!req.exists||req.data().status!=="pending")throw new Error("This request is no longer pending.");
        await archiveStudent(id,req.data(),requestId);toast("Request approved. Student archived.");await openArchive();
      }else if(action.hasAttribute("data-tasvia-reactivate")){
        if(!isAdminUser())throw new Error("Only Admin can reactivate students.");
        const id=action.getAttribute("data-tasvia-reactivate");
        if(!confirm("Reactivate "+(S.students[id]&&S.students[id].name||id)+"? Parent access will be restored."))return;
        await reactivateStudent(id);toast("Student reactivated. Existing records retained.");await openArchive();
      }
    }catch(err){console.error("TASVIA student archive:",err);toast(err.message||"Could not complete the student status change.");}
  },true);
  document.addEventListener("submit",async function(e){
    if(e.target&&e.target.id==="tasviaDiscontinueForm"){
      e.preventDefault();e.stopImmediatePropagation();
      const btn=e.target.querySelector('button[type="submit"]');if(btn)btn.disabled=true;
      try{await submitRequest(e.target)}catch(err){console.error(err);toast(err.message||"Could not submit discontinuation.");if(btn)btn.disabled=false;}
    }
  },true);
  function enhance(){
    if(!isStaffUser())return;
    const view=$("view");
    if(view){
      const heading=view.querySelector(".hd");
      const h2=heading&&heading.querySelector("h2");
      if(h2&&h2.textContent.trim()==="Students"&&!heading.querySelector("[data-tasvia-open-archive]")){
        const b=document.createElement("button");b.className="btn sm ghost";b.textContent="Archived students";b.setAttribute("data-tasvia-open-archive","1");heading.appendChild(b);
      }
    }
    const sheet=$("sheet");
    const profile=sheet&&sheet.querySelector("[data-tasvia-profile-id]");
    if(profile&&$("scrim")&&$("scrim").classList.contains("open")&&!profile.querySelector("[data-tasvia-action]")){
      const id=profile.getAttribute("data-tasvia-profile-id");
      if(id&&S.students[id]&&active(S.students[id])){
        const actions=document.createElement("div");actions.className="acts";actions.style.marginTop="10px";
        const b=document.createElement("button");b.className="btn sm danger";b.textContent="Discontinue student";b.setAttribute("data-tasvia-action","1");b.setAttribute("data-student",id);
        actions.appendChild(b);profile.appendChild(actions);
      }
    }
  }
  const observer=new MutationObserver(enhance);
  if(document.documentElement)observer.observe(document.documentElement,{subtree:true,childList:true});
  document.addEventListener("DOMContentLoaded",enhance);
})();