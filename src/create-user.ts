import {MongoClient} from 'mongodb';
import bcrypt from 'bcryptjs';
import 'dotenv/config';
const uri=process.env.MONGODB_URI;
const email=process.env.NEW_USER_EMAIL?.trim().toLowerCase();
const password=process.env.NEW_USER_PASSWORD||'';
const name=process.env.NEW_USER_NAME?.trim()||'Allvia User';
async function main(){
  if(!uri||!email||password.length<8){throw new Error('Set MONGODB_URI, NEW_USER_EMAIL and NEW_USER_PASSWORD (minimum 8 characters) in your environment first.');}
  const client=new MongoClient(uri);
  await client.connect();
  try{
    const users=client.db().collection('users');
    const passwordHash=await bcrypt.hash(password,12);
    await users.updateOne({email},{$set:{email,name,passwordHash,role:'customer',createdAt:new Date()}},{upsert:true});
    console.log('Customer account created or updated with a bcrypt password hash.');
  }finally{
    await client.close();
  }
}

main().catch(error=>{console.error(error instanceof Error?error.name:'UnknownError');process.exitCode=1;});
